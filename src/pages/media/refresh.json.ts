// Generated with the site so a deploy-hook acknowledgement is not mistaken for a live build.
export function GET() {
  return Response.json({ builtAt: new Date().toISOString() });
}
