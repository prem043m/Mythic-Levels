export default async function* nodeJsonReporter(source) {
  const results = []
  for await (const event of source) {
    if (event.type === 'test:pass' || event.type === 'test:fail') {
      const err = event.data?.details?.error
      results.push({
        name: event.data?.name || '',
        status: event.type === 'test:pass' ? 'passed' : 'failed',
        file: event.data?.file || '',
        line: event.data?.line || 0,
        message: err ? String(err.cause?.message || err.message || err) : '',
      })
    }
  }
  yield `${JSON.stringify(results)}\n`
}
