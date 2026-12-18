'use strict';

// Dragy 2.30: PROTOCOL.md. All GATT payloads are bytes.
const uuid = (short) => '0000' + short.toLowerCase() + '-0000-1000-8000-00805f9b34fb';
const GATT = Object.freeze({ master: uuid('fd00'), transfer: uuid('fd01'), notify: uuid('fd02'), shake: uuid('fd03'), status: uuid('fd04'), motion: uuid('fd05'), info: uuid('180a'), model: uuid('2a24'), serial: uuid('2a25'), firmware: uuid('2a26'), hardware: uuid('2a27'), files: uuid('fc00'), list: uuid('fc01'), fileCommand: uuid('fc02'), fileData: uuid('fc03'), spp: uuid('fcff') });
const COMMAND = Object.freeze({ queryRate: 'B562068B08000000000001002130EB07', rate10: 'B562068A0A000003000001002130640053CB', rate20: 'B562068A0A00000300000100213032002167', rate25: 'B562068A0A00000300000100213028001753', queryCfg: 'B562068B08000000000021001120EB57', query192: 'B562068B1400000400000100A4400300A4400500A4400A00A4404C15', onBoard: 'B562068A0900000300002100112004F25D', fourStar: 'B562068A2200000300001F0031100121003110010D003110000F0031100122003110012500311001E34C', start: 'B56206040400FFFF02000E61' });
const RATE_ACK = Object.freeze({10:'B562068B0A000100000001002130640052C7',20:'B562068B0A00010000000100213032002063',25:'B562068B0A0001000000010021302800164F'});
const SPP = Object.freeze({ recordStart: '0000000000207c00', recordStop: '0000000000207c04', displayOn: '0000000000207c0c', displayOff: '0000000000207c10', resetMax: '0000000000207c14', bleTimeout: '0000000000207c40', idleTimeout: '0000000000207c44', maxSpeed: '0000000000207c80', currentSpeed: '0000000000207c84', maxHeight: '0000000000207c88', currentHeight: '0000000000207c8c', recordState: '0000000000207cc0', recordFormat: '0000000000207cc4', recordFilename: '0000000000207cc8', diskFree: '0000000000207ccc', diskSpace: '0000000000207cd0', led: '0000000000207d00', oledPower: '0000000000207d40', oledReverse: '0000000000207d44', oledFlip: '0000000000207d48', oledBrightness: '0000000000207d4c', oledBleTimeout: '0000000000207d50', oledIdleTimeout: '0000000000207d54', oledRecordTimeout: '0000000000207d58', oledMinor: '0000000000207d5c', oledMain: '0000000000207d60', speedUnit: '0000000000207d64', heightUnit: '0000000000207d68' });
const SYNC = Buffer.from([0xb5, 0x62]);
const SPP_SYNC = Buffer.from([13,10,13,10]);
const hex = (s) => Buffer.from(s, 'hex');

function checksum(data) {
    let a = 0, b = 0;
    for (let i = 0; i < data.length; i++) { a = (a + data[i]) & 255; b = (b + a) & 255; }
    return Buffer.from([a,b]);
}
function ubx(cls, id, payload) {
    const header = Buffer.alloc(6);
    SYNC.copy(header); header[2] = cls; header[3] = id; header.writeUInt16LE(payload.length,4);
    const body = Buffer.concat([header,payload]);
    return Buffer.concat([body,checksum(body.slice(2))]);
}
function validFrame(frame) {
    return frame.length >= 8 && frame.slice(0,2).equals(SYNC) && frame.length === frame.readUInt16LE(4) + 8 && frame.slice(-2).equals(checksum(frame.slice(2,-2)));
}
class UbxStream {
    constructor() { this.buffer = Buffer.alloc(0); this.bad = 0; this.dropped = 0; }
    push(chunk) {
        this.buffer = Buffer.concat([this.buffer,Buffer.from(chunk)]);
        const frames = [];
        while (this.buffer.length) {
            const start = this.buffer.indexOf(SYNC);
            if (start < 0) {
                const keep = this.buffer[this.buffer.length-1] === 0xb5 ? 1 : 0;
                this.dropped += this.buffer.length - keep; this.buffer = this.buffer.slice(this.buffer.length - keep); break;
            }
            if (start) { this.dropped += start; this.buffer = this.buffer.slice(start); }
            if (this.buffer.length < 6) break;
            const length = this.buffer.readUInt16LE(4) + 8;
            if (length > 4096) { this.bad++; this.buffer = this.buffer.slice(1); continue; }
            if (this.buffer.length < length) break;
            const packet = this.buffer.slice(0,length);
            if (!validFrame(packet)) { this.bad++; this.buffer = this.buffer.slice(1); continue; }
            frames.push({ cls: packet[2], id: packet[3], payload: packet.slice(6,-2), raw: packet });
            this.buffer = this.buffer.slice(length);
        }
        return frames;
    }
}
function pvt(p) {
    if (p.length !== 92) throw new Error('NAV-PVT length');
    const tow = p.readUInt32LE(0);
    const date = Date.UTC(p.readUInt16LE(4),p[6]-1,p[7],p[8],p[9],p[10],tow % 1000);
    return { towMs:tow, utc: date, timeValid: !!(p[11] & 3), fix:p[20], fixOk: !!(p[21] & 1), satellites:p[23], lon:p.readInt32LE(24)/1e7, lat:p.readInt32LE(28)/1e7, altitude:p.readInt32LE(36)/1000, hAcc:p.readUInt32LE(40)/1000, vAcc:p.readUInt32LE(44)/1000, speed:p.readInt32LE(60)*.0036, heading:p.readInt32LE(64)/1e5, sAcc:p.readUInt32LE(68)*.0036, headAcc:p.readUInt32LE(72)/1e5, pdop:p.readUInt16LE(76)*.01 };
}
function sat(p, lite) {
    if (p.length < 8 || (p.length-8)%12) throw new Error('NAV-SAT length');
    const values=[];
    for (let x=8;x<p.length;x+=12) if (!lite || p[x+8]&8) values.push(p[x+2]);
    const strongest=values.sort((a,b)=>b-a).slice(0,4);
    return { count:(p.length-8)/12, sv4:strongest.length ? strongest.reduce((a,b)=>a+b,0)/strongest.length : 0 };
}
function dop(p) { if (p.length !== 18) throw new Error('NAV-DOP length'); return p.readUInt16LE(12)*.01; }
function shake(challenge) { if (challenge.length < 2) throw new Error('Short challenge'); const a=challenge[0], b=challenge[1]; return Buffer.from([a,b,a^b,a&b]); }
function model(name) { if (/DRGPR/.test(name)) return {version:5,lite:true,format:'ubx'}; if (/DRGLT/.test(name)) return {version:4,lite:true,format:'ubx'}; if (/DRG70/.test(name)) return {version:3,lite:false,format:'ubx'}; if (/DRG69/.test(name)) return {version:2,lite:false,format:'ascii'}; return {version:1,lite:false,format:'ascii'}; }
class AsciiStream {
    constructor(version) { this.version=version; this.buffer=''; this.day=0; this.last=null; }
    push(chunk) {
        this.buffer += Buffer.from(chunk).toString('ascii');
        const out=[];
        while (true) {
            const start=this.buffer.search(/[@$]/); if(start<0){this.buffer='';break;}
            this.buffer=this.buffer.slice(start);
            const end=this.buffer.slice(1).search(/[@$\r\n]/); if(end<0){if(this.buffer.length>4096)this.buffer='';break;}
            const record=this.buffer.slice(0,end+1); this.buffer=this.buffer.slice(end+1);
            if(record[0]!=='@')continue;
            const f=record.split(','); if(f.length<(this.version===1?9:11))continue;
            const clock=/^(\d\d)(\d\d)(\d\d)(?:\.(\d+))?/.exec(f[2]); if(!clock)continue;
            const ms=(+clock[1]*3600 + +clock[2]*60 + +clock[3])*1000 + Math.round(1000*Number('0.'+(clock[4]||0)));
            if(this.last!==null && ms<this.last-43200000)this.day+=86400000;
            this.last=ms;
            const coord=(v,sign)=>{const a=Math.abs(Number(v)),deg=Math.floor(a/100);return (deg+(a-deg*100)/60)*((sign==='S'||sign==='W'||Number(v)<0)?-1:1);};
            const speed=Number(f[1]), lat=coord(f[3],f[9]),lon=coord(f[4],f[10]); if(![speed,lat,lon].every(Number.isFinite))continue;
            out.push({towMs:this.day+ms,utc:null,timeValid:false,speed,lat,lon,gpsStatus:+f[5],fix:+f[5]?3:0,fixOk:!!+f[5],satellites:+f[6],hAcc:+f[7],altitude:+f[8],heading:+f[11]||0,pdop:null});
        }
        return out;
    }
}
function rateFromFrame(frame) { if(frame.cls!==6||frame.id!==0x8b)return null; for(const hz of [10,20,25])if(frame.raw.equals(hex(RATE_ACK[hz])))return hz;return null; }
function sppRequest(name, value) {
    if (!SPP[name]) throw new Error('Unknown SPP variable '+name);
    const address=hex(SPP[name]); const extra=value===undefined?Buffer.alloc(0):numberBytes(value);
    const body=Buffer.concat([Buffer.from([value===undefined?1:2]),address,hex('2020000000000000'),extra,Buffer.from([0xfb])]);
    return Buffer.concat([SPP_SYNC,Buffer.from([body.length]),body,SPP_SYNC]);
}
function numberBytes(value) {
    if (!Number.isSafeInteger(value)||value<0) throw new Error('SPP unsigned value');
    const b=Buffer.alloc(8); b.writeUInt32BE(Math.floor(value/0x100000000),0); b.writeUInt32BE(value%0x100000000,4); return b;
}
function readUnsigned(bytes) { let n=0; for(const b of bytes){n=n*256+b;if(!Number.isSafeInteger(n))throw new Error('SPP value exceeds safe range');}return n; }
function sppName(addr) { const key=addr.toString('hex');return Object.keys(SPP).find(k=>SPP[k]===key)||null; }
function parseSpp(packet) {
    if(packet.length<10||!packet.slice(0,4).equals(SPP_SYNC)||!packet.slice(-4).equals(SPP_SYNC))throw new Error('SPP boundary');
    const body=packet.slice(6,-4), code=packet[5];
    if(code===0xaf)return {code,ok:false,error:'Device rejected SPP request'};
    if(code===0xa0&&body.length>=10)return {code,ok:true,command:body[1],name:sppName(body.slice(2,10))};
    if(code===0xad&&body.length>=11){const n=body[0],at=n+2;if(at+9>body.length)throw new Error('Truncated SPP data');const value=body.slice(1,n+1);return {code,ok:true,command:body[at],name:sppName(body.slice(at+1,at+9)),value};}
    throw new Error('Unknown SPP response');
}
function fileChunk(data) { if(data.length<8)throw new Error('File header'); return {total:data.readUInt32BE(0),offset:data.readUInt32BE(4),data:data.slice(8)}; }
function validateAgps(data) {
    const stream=new UbxStream(), frames=stream.push(data);
    if(stream.bad||stream.dropped||stream.buffer.length||!frames.length||frames.some(f=>f.cls!==0x13))throw new Error('Invalid MGA file');
    const counts={};for(const f of frames){const key=f.id.toString(16).padStart(2,'0');counts[key]=(counts[key]||0)+1;}
    return {bytes:data.length,frames:frames.length,counts};
}
module.exports={GATT,COMMAND,RATE_ACK,SPP,hex,checksum,ubx,validFrame,UbxStream,AsciiStream,pvt,sat,dop,shake,model,rateFromFrame,sppRequest,parseSpp,numberBytes,readUnsigned,sppName,fileChunk,validateAgps};
