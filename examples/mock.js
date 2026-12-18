'use strict';

const { DragyClient, MockBle } = require('..');

async function main() {
    const provider = new MockBle({ auto: false });
    const client = new DragyClient(provider);
    let lastSample = null;
    client.on('sample', sample => { lastSample = sample; });
    try {
        const [device] = await client.scan();
        await client.connect(device);
        await client.setRate(25);
        console.log('Connected:', client.device.name, 'Battery:', client.battery, '%');
        for (let second = 1; second <= 10; second++) {
            for (let i = 0; i < 25; i++) provider.tick(40);
            if (lastSample) console.log(`${second}s: ${lastSample.speed.toFixed(1)} km/h, ${lastSample.satellites} satellites`);
        }
    } finally {
        await client.disconnect();
    }
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
