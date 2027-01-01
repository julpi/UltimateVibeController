// A made-up VSD N1, down to the bytes on the USB cable: it takes the reports src/device.js writes and
// sends the ones it reads, and does with them what the real pad was seen to do
// (reference/protocol-notes.md). So everything above the cable is the deck's own code.
//
//   down/up(control), turn(by)   what a finger does; controls are named as in src/controls.js
//   screen(slot)                 the picture on a screen (1-15 the keys, 16-18 the strip), or null
//   unplug(), plug()             the USB cable
//   faults                       what the host did wrong, in words
//
// CabledN1 is the same with a real pad behind it: everything the host writes goes to that one too, so its
// screens show the run. Presses are still made here, as the reports the real one would send.
const EventEmitter = require('node:events');
const C = require('../../src/controls');

const VID = 0x5548;
const PID = 0x1002;
const OUT = 1025; // the report id, then 1024 bytes
const IN = 512;
const CRT = Buffer.from('CRT\0\0');
const SCREENS = 18;
const CONTROL_IDS = {
  ...Object.fromEntries(C.KEYS.map(k => [k.id, k.index + 1])), round1: 0x1e, round2: 0x1f, knob: 0x23,
};
const TURN = { left: 0x32, right: 0x33 };
const DOCK = 0x33;
const AWAKE_MS = 3000; // this long without CONNECT and it goes back to its own face

class N1 extends EventEmitter {
  constructor({ now = Date.now, serial = 'SIM000000001' } = {}) {
    super();
    this.serial = serial;
    this.now = now;
    this.faults = [];
    this.plugged = true;
    this.brightness = 100;
    this._reset();
  }

  _reset() {
    this._dock = false;
    this._heard = null;     // when the last CONNECT came
    this.asleep = false;
    this._shown = new Map();
    this._next = new Map(); // drawn or cleared, waiting for the commit
    this._image = null;     // { slot, size, parts } while a picture is coming in
    this._round = null;     // the round button it is reporting
  }

  // 'dock': the host owns the screens. 'calculator': its own face, deaf to pictures.
  get mode() {
    if (this._dock && this.now() - this._heard > AWAKE_MS) this._reset();
    return this._dock ? 'dock' : 'calculator';
  }
  screen(slot) { return (this.mode === 'dock' && this._shown.get(slot)) || null; }

  // One output report from the host.
  write(report) {
    if (!this.plugged) throw new Error('could not write to device');
    if (report.length !== OUT) { this.faults.push(`a report of ${report.length} bytes, not ${OUT}`); return; }
    const data = Buffer.from(report.subarray(1));
    // It counts bytes: whatever comes while a picture is due is taken for the picture.
    if (this._image) {
      const im = this._image;
      im.parts.push(data);
      if (im.parts.length * data.length >= im.size) {
        this._next.set(im.slot, Buffer.concat(im.parts).subarray(0, im.size));
        this._image = null;
      }
      return;
    }
    if (!data.subarray(0, CRT.length).equals(CRT)) { this.faults.push('a report that is no command'); return; }
    const args = data.subarray(CRT.length);
    const is = verb => args.subarray(0, verb.length).toString('latin1') === verb;
    const dock = this.mode === 'dock';
    if (is('CONNECT')) this._heard = this.now();
    else if (is('LIG')) this.brightness = args[5];
    // Dropped without a word until the host has announced itself.
    else if (is('MOD')) { if (this._heard !== null) this._dock = args[5] === DOCK; }
    else if (!dock) this.faults.push(`${args.subarray(0, 3)} in calculator mode`);
    else if (is('DIS')) this.asleep = false;
    else if (is('HAN')) this.asleep = true;
    else if (is('BAT')) {
      const slot = args[7];
      if (slot < 1 || slot > SCREENS) this.faults.push(`a picture for screen ${slot}`);
      this._image = { size: args.readUInt32BE(3), slot, parts: [] };
    } else if (is('CLE') && args[5] === 0x44) this._reset(); // goodbye
    else if (is('CLE')) {
      if (args[6] === 0xff) for (let s = 1; s <= SCREENS; s++) this._next.set(s, null);
      else this._next.set(args[6], null);
    } else if (is('STP')) {
      const changed = [...this._next.keys()];
      for (const [slot, picture] of this._next) this._shown.set(slot, picture);
      this._next.clear();
      this.emit('screens', changed);
    }
  }

  _report(id, state) {
    if (!this.plugged || this.mode !== 'dock') return;
    const b = Buffer.alloc(IN);
    b.write('ACK\0\0OK\0\0', 'latin1');
    b[9] = id;
    b[10] = state;
    this.emit('data', b);
  }
  _id(control) {
    if (!CONTROL_IDS[control]) throw new Error(`the pad has nothing called ${control} to press`);
    return CONTROL_IDS[control];
  }
  down(control) {
    const id = this._id(control);
    if (control.startsWith('round')) {
      if (this._round) return; // one round button at a time
      this._round = control;
    }
    this._report(id, 1);
  }
  up(control) {
    const id = this._id(control);
    if (control.startsWith('round')) {
      if (this._round !== control) return;
      this._round = null;
    }
    this._report(id, 0);
  }
  // One report per detent, always with state 0.
  turn(by) { for (let i = 0; i < Math.abs(by); i++) this._report(by < 0 ? TURN.left : TURN.right, 0); }

  unplug() {
    this.plugged = false;
    this._reset();
    this.emit('unplugged');
  }
  plug() { this.plugged = true; }
}

class CabledN1 extends N1 {
  // hid: the node-hid module, or what stands in for it.
  constructor(hid, options) {
    const own = hid.devices().find(d => d.vendorId === VID && d.productId === PID && d.usagePage === 0xffa0);
    if (!own) throw new Error('no real pad is plugged in');
    super({ ...options, serial: own.serialNumber });
    this.cable = new hid.HID(own.path);
    this.cable.on('data', b => this._touched(Buffer.from(b)));
    this.cable.on('error', e => this._lost(e));
  }

  // To the real one first: a screen counts as shown once its bytes are on the cable.
  write(report) {
    if (this.plugged && this.cable) {
      try { this.cable.write(report); } catch (e) { this._lost(e); }
    }
    super.write(report);
  }
  // A finger on the real pad would spoil the run, so it changes nothing and is told at the end.
  _touched(b) {
    const control = Object.keys(CONTROL_IDS).find(c => CONTROL_IDS[c] === b[9]) || (Object.values(TURN).includes(b[9]) && 'knob');
    if (control) this.faults.push(`somebody pressed or turned ${control} on the pad during the run`);
  }
  _lost(e) {
    if (!this.cable) return;
    this.cable = null;
    this.faults.push(`the real pad was lost: ${e.message}`);
    this.unplug();
  }
}

// Stands in for the node-hid module, with these pads as the only things on USB.
function fakeHid(...n1s) {
  const pathOf = i => `sim-n1${i ? `-${i + 1}` : ''}`;
  class HID extends EventEmitter {
    constructor(path) {
      super();
      const n1 = n1s.find((n, i) => n.plugged && pathOf(i) === path);
      if (!n1) throw new Error(`cannot open device with path ${path}`);
      this.n1 = n1;
      this.data = b => this.emit('data', b);
      this.gone = () => { this.close(); this.emit('error', new Error('could not read from HID device')); };
      n1.on('data', this.data);
      n1.on('unplugged', this.gone);
    }
    write(b) { this.n1.write(b); return b.length; }
    close() { this.n1.off('data', this.data); this.n1.off('unplugged', this.gone); }
  }
  return {
    HID,
    // The keyboard on interface 1 comes first, as on the real one.
    devices: () => n1s.flatMap((n1, i) => {
      const entry = { vendorId: VID, productId: PID, product: 'HOTSPOTEKUSB HID DEMO', serialNumber: n1.serial };
      return n1.plugged ? [
        { ...entry, path: `${pathOf(i)}-keyboard`, interface: 1, usagePage: 1, usage: 6 },
        { ...entry, path: pathOf(i), interface: 0, usagePage: 0xffa0, usage: 1 },
      ] : [];
    }),
  };
}

module.exports = { N1, CabledN1, fakeHid };
