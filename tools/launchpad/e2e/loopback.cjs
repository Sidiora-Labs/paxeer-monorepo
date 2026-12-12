// Process-local DNS for Next SSR. The TLS adapter listens only on loopback.
const dns = require('node:dns')
const lookup = dns.lookup
dns.lookup = function (host, options, cb) {
  if (host !== 'rig.test') return lookup.apply(this, arguments)
  if (typeof options === 'function') return options(null, '127.0.0.2', 4)
  if (options?.all) return cb(null, [{ address: '127.0.0.2', family: 4 }])
  cb(null, '127.0.0.2', 4)
}
