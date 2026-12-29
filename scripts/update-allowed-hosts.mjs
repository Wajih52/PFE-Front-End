import fs from 'node:fs';
import os from 'node:os';

const angularJsonPath = './angular.json';
const hosts = new Set(['localhost', '127.0.0.1']);

for (const ifaces of Object.values(os.networkInterfaces())) {
  for (const iface of ifaces ?? []) {
    if (iface.family === 'IPv4' && !iface.internal) {
      hosts.add(iface.address);
    }
  }
}

const config = JSON.parse(fs.readFileSync(angularJsonPath, 'utf8'));
const project =
  config.projects?.agenceEvenementielleFront ?? Object.values(config.projects)[0];
project.architect.serve.options ??= {};
project.architect.serve.options.allowedHosts = [...hosts];

fs.writeFileSync(angularJsonPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
console.log(
  '[allowedHosts] Hôtes autorisés :',
  project.architect.serve.options.allowedHosts.join(', ')
);