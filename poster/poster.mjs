#!/usr/bin/env node
// The scheduled poster of borges-android: node poster.mjs run | status | new. See README.md (pt-BR).
// Task Scheduler runs "run" every few minutes; it posts the queue in <home>\posts\queue from the phone's apps.

if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`O robô de postagens precisa do Node 22 ou mais novo (este é o ${process.versions.node}).`);
  process.exit(1);
}

const { main } = await import('./lib/cli.mjs');
process.exitCode = await main(process.argv.slice(2));
