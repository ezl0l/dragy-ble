'use strict';
const P=require('./protocol');
const {GATT,SPP}=P;
const WEEK=604800000;

// Deterministic simulated peripheral, at the same byte boundary as a future GATT transport.
function pvtPacket(s) {
    const p=Buffer.alloc(92),date=new Date(s.utc);
    p.writeUInt32LE(s.towMs%WEEK,0);p.writeUInt16LE(date.getUTCFullYear(),4);
    p[6]=date.getUTCMonth()+1;p[7]=date.getUTCDate();p[8]=date.getUTCHours();p[9]=date.getUTCMinutes();p[10]=date.getUTCSeconds();p[11]=3;
    p[20]=s.fix===undefined?3:s.fix;p[21]=p[20]===3?1:0;p[23]=s.satellites||14;
    p.writeInt32LE(Math.round(s.lon*1e7),24);p.writeInt32LE(Math.round(s.lat*1e7),28);p.writeInt32LE(Math.round(s.altitude*1000),36);
    p.writeUInt32LE(1200,40);p.writeUInt32LE(1600,44);p.writeInt32LE(Math.round(s.speed/.0036),60);p.writeInt32LE(Math.round((s.heading||0)*1e5),64);p.writeUInt32LE(100,68);p.writeUInt32LE(150000,72);p.writeUInt16LE(85,76);
    return P.ubx(1,7,p);
}
function satPacket() {const p=Buffer.alloc(8+14*12);p[5]=14;for(let i=0;i<14;i++){p[8+i*12+2]=36+i%10;p[8+i*12+8]=8;}return P.ubx(1,0x35,p);}
function dopPacket(){const p=Buffer.alloc(18);p.writeUInt16LE(72,12);return P.ubx(1,4,p);}
function mgaTime(utc){const p=Buffer.alloc(24),d=new Date(utc);p[0]=16;p[3]=18;p.writeUInt16LE(d.getUTCFullYear(),4);p[6]=d.getUTCMonth()+1;p[7]=d.getUTCDate();p[8]=d.getUTCHours();p[9]=d.getUTCMinutes();p[10]=d.getUTCSeconds();p.writeUInt32LE(d.getUTCMilliseconds()*1000000,12);p.writeUInt16LE(10,16);return P.ubx(0x13,0x40,p);}
function dragSpeed(t,drive){const k=drive==='RWD'?.85:1;if(t<1.6)return 0;t-=1.6;const v7=(31*7-.85*49)*k;const vmax=Math.min(305,v7+15*k*10);if(t<7)return(31*t-.85*t*t)*k;if(t<17)return Math.min(vmax,v7+(t-7)*15*k);if(t<29)return vmax;if(t<34)return Math.max(0,vmax-(t-29)*vmax/4.5);return 0;}
function tracePoint(t,scenario,drive,base) {
    if(scenario==='track') {const a=(t-.8)*Math.PI/12;const radius=110;return {utc:base+Math.round(t*1000),towMs:(base%WEEK+Math.round(t*1000))%WEEK,lat:56.838+radius*Math.sin(a)/111111,lon:60.597+radius*Math.cos(a)/61000,altitude:242+Math.sin(a),speed:103.7,heading:(-a*180/Math.PI+360)%360,fix:3,satellites:14};}
    const duration=37.0, cycle=Math.floor(t/duration), local=t%duration;const speed=dragSpeed(local,drive);let distance=0;
    // Ground distance for the demo is independent of the measurement engine.
    for(let i=0;i<local;i+=.1)distance+=dragSpeed(i,drive)/3.6*Math.min(.1,local-i);
    return {utc:base+Math.round(t*1000),towMs:(base%WEEK+Math.round(t*1000))%WEEK,lat:56.838+cycle*.008+distance/111111,lon:60.597,altitude:242+distance*.002,speed,heading:0,fix:3,satellites:14};
}
function sppReply(name,value){const data=P.numberBytes(value);const body=Buffer.concat([Buffer.from([0xad,data.length]),data,Buffer.from([0xfb,1]),P.hex(SPP[name])]);return Buffer.concat([Buffer.from([13,10,13,10,body.length]),body,Buffer.from([13,10,13,10])]);}
function sppOk(name,command){const body=Buffer.concat([Buffer.from([0xa0,0xfb,command]),P.hex(SPP[name])]);return Buffer.concat([Buffer.from([13,10,13,10,body.length]),body,Buffer.from([13,10,13,10])]);}
class MockBle {
    constructor(options){options=options||{};this.mock=true;this.hz=25;this.mtu=185;this.connected=false;this.unlocked=false;this.callbacks={};this.commandLog=[];this.base=Date.now();this.clock=0;this.sequence=0;this.scenario='drag';this.drive='AWD';this.speed=0;this.recording=false;this.timer=null;this.auto=options.auto!==false;this.values={recordState:0,diskFree:902000000,diskSpace:1000000000,led:75,oledBrightness:60,oledPower:1,oledReverse:0,oledFlip:0,oledMain:11,oledMinor:21,speedUnit:0,heightUnit:0,oledBleTimeout:30000,oledIdleTimeout:30000,oledRecordTimeout:0,maxSpeed:0,recordFormat:0};this.record=[];this.archive={};this.agps=new P.UbxStream();this.mgaFrames=0;}
    async scan(){return [{id:'mock-dragy-pro',name:'DRGPR DEMO',rssi:-48,services:[GATT.master,GATT.files]}];}
    async connect(id){if(id!=='mock-dragy-pro')throw Error('Unknown device');this.connected=true;this.unlocked=false;return this.discover();}
    async discover(){if(!this.connected)throw Error('Disconnected');return Object.keys(GATT).map(k=>GATT[k]);}
    async requestMtu(n){return Math.min(n,this.mtu);}
    async read(id){if(!this.connected)throw Error('Disconnected');if(id===GATT.shake)return Buffer.from([0x12,0x34]);if(id===GATT.status)return Buffer.from([0,86]);if(id===GATT.model)return Buffer.from('DRGPR (mock)');if(id===GATT.serial)return Buffer.from('DEMO-0001');if(id===GATT.hardware)return Buffer.from('Mock');if(id===GATT.firmware)return Buffer.from('Mock / UBX');if(id===GATT.list){const names=Object.keys(this.archive);return names.length?Buffer.from('0 '+names[0]+' '+this.archive[names[0]].length):Buffer.alloc(0);}if(id===GATT.fileCommand)return Buffer.from('ACK!');throw Error('Unsupported read '+id);}
    async subscribe(id,fn){this.callbacks[id]=fn;if(id===GATT.notify&&this.auto&&!this.timer)this.timer=setInterval(()=>this.tick(20),20);return ()=>{if(this.callbacks[id]===fn)delete this.callbacks[id];};}
    send(id,b){if(this.callbacks[id])this.callbacks[id](b);}
    startScenario(name,drive){this.scenario=name;this.drive=drive;this.clock=0;this.base=Date.now();this.sequence=0;}
    sample(){const s=tracePoint(this.clock,this.scenario,this.drive,this.base);this.speed=s.speed;return s;}
    tick(dt){if(!this.connected||!this.unlocked)return;this.clock+=dt*.001;const interval=1000/this.hz;
        while((this.sequence+1)*interval<=this.clock*1000+1e-5){this.sequence++;const s=tracePoint(this.sequence*interval/1000,this.scenario,this.drive,this.base);this.speed=s.speed;this.values.maxSpeed=Math.max(this.values.maxSpeed,Math.round(s.speed/.0036));const data=pvtPacket(s);if(this.recording)this.record.push(data);if(this.sequence%this.hz===0)this.send(GATT.notify,Buffer.concat([satPacket(),dopPacket()]));const slice=Math.min(data.length-1,15+(this.sequence%40));this.send(GATT.notify,data.slice(0,slice));this.send(GATT.notify,data.slice(slice));}}

    async write(id,bytes){const b=Buffer.from(bytes);if(!this.connected)throw Error('Disconnected');this.commandLog.push({id,hex:b.toString('hex')});if(this.commandLog.length>200)this.commandLog.shift();if(id===GATT.shake){if(!b.equals(P.shake(Buffer.from([0x12,0x34]))))throw Error('Handshake rejected');this.unlocked=true;return;}if(!this.unlocked)throw Error('Handshake required');if(id===GATT.transfer){const cmd=b.toString('hex').toUpperCase();const found=[10,20,25].find(hz=>cmd===P.COMMAND['rate'+hz]);if(found){this.hz=found;this.sequence=Math.floor(this.clock*1000/(1000/this.hz));return;}if(cmd===P.COMMAND.queryRate){this.send(GATT.notify,P.hex(P.RATE_ACK[this.hz]));return;}if(b.length){for(const f of this.agps.push(b))if(f.cls===0x13)this.mgaFrames++;}return;}if(id===GATT.status&&b[0]===0x41){this.values.led=b[1];return;}if(id===GATT.spp){if(b.length<27||b[4]!==b.length-9||b[b.length-5]!==0xfb)throw Error('Bad SPP frame');const name=P.sppName(b.slice(6,14)),op=b[5];if(!name)throw Error('Unknown SPP address');if(op===1){const value=name==='currentSpeed'?Math.round(this.speed/.0036):(this.values[name]||0);this.send(id,sppReply(name,value));return;}if(op===2){const value=P.readUnsigned(b.slice(22,-5));this.values[name]=value;if(name==='recordStart'){this.record=[];this.recording=true;this.values.recordState=1;}if(name==='recordStop'){this.recording=false;this.values.recordState=0;this.archive['DRAG_'+Date.now()+'.bin']=Buffer.concat(this.record);this.record=[];}if(name==='resetMax')this.values.maxSpeed=0;this.send(id,sppOk(name,op));return;}throw Error('SPP command');}if(id===GATT.fileData){const data=this.archive[b.toString('utf8')];if(!b.length)return;if(!data)throw Error('File not found');for(let i=0;i<data.length;i+=this.mtu-11){const h=Buffer.alloc(8);h.writeUInt32BE(data.length,0);h.writeUInt32BE(i,4);this.send(id,Buffer.concat([h,data.slice(i,i+this.mtu-11)]));}return;}if(id===GATT.fileCommand){delete this.archive[b.toString('utf8')];return;}throw Error('Unsupported GATT write '+id);}
    async disconnect(){if(this.timer)clearInterval(this.timer);this.timer=null;this.connected=false;this.unlocked=false;this.callbacks={};}
}
module.exports={MockBle,pvtPacket,satPacket,dopPacket,mgaTime,tracePoint,dragSpeed};
