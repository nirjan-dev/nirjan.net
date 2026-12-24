import type { APIRoute } from 'astro';
import { readFile } from 'node:fs/promises';
import { coverDir } from '../../../covers';
import { posters } from '../../../media';
import { cacheDir, poster } from '../../../popfeed/pds';

export function getStaticPaths() {
  return Array.from(posters, path => {
    const file = path.slice('/media/covers/'.length);
    const extension = file.split('.')[1];
    return {
      params: { file },
      props: { file, mime: `image/${extension === 'jpg' ? 'jpeg' : extension}` },
    };
  });
}

export const GET: APIRoute<{ file: string; mime: string }> = async ({ props }) => {
  const image = props.file.startsWith('popfeed-')
    ? await poster(cacheDir, props.file.slice('popfeed-'.length).split('.')[0])
    : await readFile(`${coverDir}/${props.file}`);
  return new Response(image, { headers: { 'Content-Type': props.mime } });
};
