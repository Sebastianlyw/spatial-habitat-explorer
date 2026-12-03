/** @type {import('jest').Config} */
const moduleNameMapper = {
  '^@she/(shared-types|content|viewer-core|performance-monitor|viewer-three|viewer-playcanvas|viewer-cesium)$': '<rootDir>/packages/$1/src/index.ts',
  '\\.css$': '<rootDir>/tests/jest/style-stub.cjs',
  // three ships ESM only (its CJS entry is a deprecated shim); transpile the ESM build for Jest.
  '^three$': '<rootDir>/packages/viewer-three/node_modules/three/build/three.module.js',
};

const tsJest = ['ts-jest', { tsconfig: '<rootDir>/tsconfig.jest.json' }];
const transform = {
  '^.+\\.tsx?$': tsJest,
  'three[\\\\/]build[\\\\/].*\\.js$': tsJest,
};
// Transform nothing from node_modules except three's ESM build.
const transformIgnorePatterns = ['[\\\\/]node_modules[\\\\/](?!(\\.pnpm[\\\\/]three@[^\\\\/]+[\\\\/]node_modules[\\\\/])?three[\\\\/])'];

module.exports = {
  projects: [
    {
      displayName: 'unit',
      testEnvironment: 'node',
      roots: ['<rootDir>/packages'],
      testMatch: ['**/__tests__/**/*.test.ts'],
      moduleNameMapper,
      transform,
      transformIgnorePatterns,
    },
    {
      displayName: 'web',
      testEnvironment: 'jsdom',
      roots: ['<rootDir>/apps/web/src'],
      testMatch: ['**/__tests__/**/*.test.tsx'],
      setupFilesAfterEnv: ['<rootDir>/tests/jest/setup-dom.ts'],
      moduleNameMapper,
      transform,
      transformIgnorePatterns,
    },
  ],
  collectCoverageFrom: [
    'packages/*/src/**/*.ts',
    'apps/web/src/**/*.{ts,tsx}',
    '!**/__tests__/**',
    '!apps/web/src/main.tsx',
    '!apps/web/src/default-services.ts',
  ],
};
