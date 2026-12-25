import { Fragment } from 'react';

// Metro removes this branch and its entire dependency tree in release builds.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const demo: typeof import('@/demo/DemoKitchen') | null = __DEV__ ? require('@/demo/DemoKitchen') : null;
export const Kitchen = demo?.DemoKitchen ?? Fragment;
export const DemoControls = demo?.DemoControls;
