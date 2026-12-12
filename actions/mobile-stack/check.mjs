import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const core = {
  expo: '57.0.x', react: '19.2.3', 'react-native': '0.86.3',
  'react-dom': '19.2.3', 'react-native-web': '0.21.x',
};
const skia = '@shopify/react-native-skia';
const kit = '@gornitsa/kit';
const profiles = [
  { 'react-native-svg': '15.15.4' },
  { [skia]: '2.6.2' },
  { 'react-native-reanimated': '4.5.1', 'react-native-worklets': '0.10.1' },
  { three: '0.184.0', 'expo-gl': '57.0.3', '@types/three': '0.184.0' },
  { 'expo-audio': '57.0.5' },
  { [kit]: '1.1.0' },
];
const trials = ['postprocessing', 'n8ao', 'three.quarks', 'gsap', 'zzfx',
  '@dimforge/rapier3d-compat', '@dimforge/rapier3d-compact', '@dimforge/rapier3d',
  'react-native-wgpu'];

// Проверяем манифест и корень npm lock. Вложенный Rapier из @types/three не часть игры.
export function check(pkg, lock) {
  const packages = lock?.packages;
  if (!packages?.['']) return ['Нужен package-lock.json с packages[""]'];
  const errors = [];
  const runtime = { ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies };
  const direct = { ...runtime, ...pkg.devDependencies };
  const has = name => Object.hasOwn(direct, name);
  const required = { ...core, typescript: '6.0.3' };
  for (const profile of profiles) {
    if (Object.keys(profile).some(has) || (has(skia) && profile['react-native-worklets'])) {
      Object.assign(required, profile);
    }
  }
  if (![skia, 'react-native-svg', 'three'].some(has)) errors.push('Нужен SVG, Skia или Three.js');
  for (const name of trials) {
    if (Object.hasOwn(runtime, name)) errors.push(name + ' — только в отдельной пробе');
  }
  for (const [name, version] of Object.entries(required)) {
    const section = ['typescript', '@types/three'].includes(name) ? 'devDependencies' : 'dependencies';
    const spec = pkg[section]?.[name];
    const entry = packages['node_modules/' + name];
    if (!spec) {
      errors.push(name + ' нужен в ' + section);
      continue;
    }
    if (spec !== packages[''][section]?.[name]) errors.push(name + ' — обновите package-lock.json');
    const actual = entry?.version;
    const match = version.endsWith('.x')
      ? /^\d+\.\d+\.\d+$/.test(actual) && actual.startsWith(version.slice(0, -1))
      : actual === version;
    if (!match || (entry?.name && entry.name !== name)) {
      errors.push(name + ' — требуется ' + version + ', в lock ' + (actual ?? 'нет'));
    }
    if (name === kit && (spec !== 'github:Nefeste/gornitsa-kit#v1.1.0' ||
        !entry?.resolved?.endsWith('#564dc876ab30bf9661af0c864743d692c62de2ed'))) {
      errors.push(kit + ' — проверьте тег v1.1.0 и коммит в lock');
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dirs = process.argv.slice(2);
  for (const dir of dirs.length ? dirs : ['.']) {
    const read = file => JSON.parse(readFileSync(resolve(dir, file), 'utf8'));
    try {
      const errors = check(read('package.json'), read('package-lock.json'));
      if (errors.length) {
        for (const error of errors) console.error('%s — %s', dir, error);
        process.exitCode = 1;
      } else console.log('%s — стек SDK 57 совпадает', dir);
    } catch (error) {
      console.error('%s — %s', dir, error.message);
      process.exitCode = 1;
    }
  }
}
