// Keep Netlify Forms responsible for parsing the original request.
export default async (_request, context) => context.next()

export const config = {
  path: '/thank-you',
  rateLimit: {
    windowLimit: 12,
    windowSize: 60,
    aggregateBy: ['ip','domain']
  }
}
