import { works } from '../../media';
import { shelves } from '../../mediaLabels';

// The editor needs public titles only, never reviews, tokens or upstream requests.
export function GET() {
  return Response.json(works.map(({ id, kind, title, year, creator }) => ({
    id,
    kind: shelves[kind].label,
    label: [title, year, creator].filter(Boolean).join(' · '),
  })).sort((a, b) => a.label.localeCompare(b.label)));
}
