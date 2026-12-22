export const sections = [
  { id: 'blog', name: 'Blog', label: 'Post', description: 'Longer pieces about life away from the keyboard.' },
  { id: 'notes', name: 'Notes', label: 'Note', description: 'Short thoughts and things worth remembering.' },
  { id: 'reviews', name: 'Reviews', label: 'Review', description: 'What stayed with me after the credits, the last page or the last track.' },
] as const;

export type Section = (typeof sections)[number];
