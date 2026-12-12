import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../actions/mobile-stack/check.mjs';

function game(extra = {}, dev = {}) {
  const pkg = {
    dependencies: {
      expo: '57.0.33', react: '19.2.3', 'react-native': '0.86.3',
      'react-dom': '19.2.3', 'react-native-web': '0.21.4', 'react-native-svg': '15.15.4',
      ...extra,
    },
    devDependencies: { typescript: '6.0.3', ...dev },
  };
  const packages = { '': structuredClone(pkg) };
  for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    packages['node_modules/' + name] = { version };
  }
  return [pkg, { packages }];
}

test('SVG самодостаточен, Expo допускает патч, диапазон сверяется с lock', () => {
  const [pkg, lock] = game();
  pkg.dependencies.expo = lock.packages[''].dependencies.expo = '~57.0.24';
  assert.deepEqual(check(pkg, lock), []);
  lock.packages['node_modules/expo'].version = '58.0.0';
  assert.match(check(pkg, lock).join(), /expo/);
});

test('неполный lock, расходящиеся манифесты и подмена версии', () => {
  const [pkg, lock] = game();
  assert.ok(check(pkg, {}).length);
  pkg.dependencies.react = '^19';
  delete lock.packages['node_modules/typescript'];
  assert.equal(check(pkg, lock).length, 2);
});

test('Skia требует совместимую пару Reanimated и Worklets', () => {
  const skia = { '@shopify/react-native-skia': '2.6.2' };
  assert.equal(check(...game(skia)).length, 2);
  assert.deepEqual(check(...game({ ...skia,
    'react-native-reanimated': '4.5.1', 'react-native-worklets': '0.10.1' })), []);
});

test('Three, GL и типы идут вместе, пробный рендерер не проходит', () => {
  const scene = { three: '0.184.0', 'expo-gl': '57.0.3' };
  assert.match(check(...game(scene)).join(), /@types\/three/);
  const dev = { '@types/three': '0.184.0' };
  assert.deepEqual(check(...game(scene, dev)), []);
  assert.match(check(...game({ ...scene, three: '0.187.0' }, dev)).join(), /three/);
});

test('транзитивные типы и инструменты не попадают в список библиотек игры', () => {
  const [pkg, lock] = game({}, { zzfx: '1.4.0' });
  lock.packages['node_modules/@dimforge/rapier3d-compat'] = { version: '0.12.0' };
  assert.deepEqual(check(pkg, lock), []);
  assert.equal(check(...game({ n8ao: '2.0.1', postprocessing: '6.39.6' })).length, 2);
  pkg.optionalDependencies = { gsap: '3.15.1' };
  assert.match(check(pkg, lock).join(), /gsap/);
});

test('неподвижный тег набора и коммит сверяются вместе', () => {
  const [pkg, lock] = game({ '@gornitsa/kit': 'github:Nefeste/gornitsa-kit#v1.1.0' });
  const entry = lock.packages['node_modules/@gornitsa/kit'];
  entry.version = '1.1.0';
  assert.equal(check(pkg, lock).length, 1);
  entry.resolved = 'git+ssh://git@github.com/Nefeste/gornitsa-kit.git#564dc876ab30bf9661af0c864743d692c62de2ed';
  assert.deepEqual(check(pkg, lock), []);
});
