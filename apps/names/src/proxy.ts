import { type NextRequest, NextResponse } from 'next/server.js';
import { shellDependencies } from './app/_pns/[label]/[[...path]]/route.ts';
import { nameProblem } from './lib/answers.ts';
import { refusal, serve, siteForHost } from './lib/serve.ts';

export async function proxy(request: NextRequest): Promise<Response> {
  const domain = process.env.NAMES_SHELL_DOMAIN;
  const name = domain ? siteForHost(request.headers.get('host') ?? '', domain) : null;
  if (!name) {
    const response = NextResponse.next();
    response.headers.set('X-Frame-Options', 'DENY');
    return response;
  }
  const problem = nameProblem(name);
  if (problem) return refusal(request, 400, problem);
  // Keep the original escapes until the path has passed validation.
  return serve(request, shellDependencies());
}

export const config = { matcher: ['/:path*'] };
