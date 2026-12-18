import {test} from 'node:test';
import assert from 'node:assert/strict';
import P from '../protocol.js';
import M from '../mock-ble.js';
import C from '../client.js';

test('synthetic PVT layout, split sync, checksums and resync',()=>{
  const b=Buffer.from('B56201075C0040E20100EA070C120800000000000000000000000300000C505E1E2460CAE0210000000090D00300B0040000D0070000000000000000000000000000826C00004054890064000000400D030055000000000000000000000000000000CA23','hex');
  assert.equal(b.length,100);assert.ok(P.validFrame(b));
  const stream=new P.UbxStream();assert.equal(stream.push(Buffer.concat([Buffer.from([1,2]),b.slice(0,1)])).length,0);
  const f=stream.push(b.slice(1))[0],p=P.pvt(f.payload);assert.equal(p.towMs,123456);assert.equal(p.lat,56.838);assert.equal(p.lon,60.597);assert.equal(p.altitude,250);assert.ok(Math.abs(p.speed-100.0008)<1e-8);assert.equal(p.satellites,12);
  const corrupt=Buffer.from(b);corrupt[50]^=1;assert.equal(stream.push(Buffer.concat([corrupt,b])).length,1);assert.equal(stream.bad,1);
  for(const cmd of Object.values(P.COMMAND))assert.ok(P.validFrame(P.hex(cmd)));
  for(const cmd of Object.values(P.RATE_ACK))assert.ok(P.validFrame(P.hex(cmd)));
  assert.equal(P.shake(Buffer.from([0x12,0x34])).toString('hex'),'12342610');
  assert.equal(P.sppRequest('currentSpeed').toString('hex'),'0d0a0d0a12010000000000207c842020000000000000fb0d0a0d0a');
  assert.equal(P.validateAgps(M.mgaTime(Date.UTC(2026,11,18))).frames,1);assert.throws(()=>P.validateAgps(b),/Invalid MGA/);
});
test('ASCII versions and hemispheres with fragmented text notifications',()=>{const d=new P.AsciiStream(2);assert.equal(d.push(Buffer.from('@,100,1234')).length,0);const [row]=d.push(Buffer.from('56.50,5630.0,6030.0,1,12,1,200,S,W,90\n'));assert.equal(row.speed,100);assert.equal(row.lat,-56.5);assert.equal(row.lon,-60.5);assert.equal(row.towMs,45296500);});
test('full GATT transaction, rate controls, MGA upload, SPP settings and memory roundtrip',async()=>{const provider=new M.MockBle({auto:false}),client=new C.DragyClient(provider);const samples=[];client.on('sample',s=>samples.push(s));await client.connect((await client.scan())[0]);assert.equal(client.state,'connected');assert.equal(client.battery,86);assert.equal(client.hz,25);assert.equal(provider.commandLog[0].hex,'12342610');await client.setRate(20);assert.equal(client.hz,20);await client.refreshSpp();assert.equal(client.values.led,75);await client.setLed(50);await client.spp('led');assert.equal(client.values.led,50);await client.uploadAgps(M.mgaTime(Date.now()),{noDelay:true});assert.equal(provider.mgaFrames,1);await client.startMemory(0);for(let i=0;i<100;i++)provider.tick(20);await client.stopMemory();const file=await client.listFile();assert.ok(file.bytes>0);const raw=await client.downloadFile(file.name);assert.equal(raw.length,file.bytes);assert.equal(new P.UbxStream().push(raw).length,40);await client.deleteFile(file.name);assert.equal(await client.listFile(),null);assert.equal(samples.length,40);await client.disconnect();assert.equal(client.state,'disconnected');});
