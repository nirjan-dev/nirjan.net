import type { APIRoute } from 'astro';
import { feed } from '../../feed';
import { sections, type Section } from '../../sections';

export function getStaticPaths() {
  return sections.map(section => ({ params: { section: section.id }, props: { section } }));
}

export const GET: APIRoute<{ section: Section }> = ({ site, props }) => feed(site!, props.section);
