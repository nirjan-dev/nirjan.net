import { statSync } from 'node:fs';
import { library } from './library';

export { kinds, type Work, type Kind, type DiaryEntry, type Status } from './library';

const files = import.meta.glob<string>('./content/{media,log}/**/*.{yml,yaml}', {
  eager: true, query: '?raw', import: 'default',
});
export const { works, diary, byId } = library(Object.entries(files), path =>
  statSync(`public${path}`, { throwIfNoEntry: false })?.isFile() ?? false,
);
