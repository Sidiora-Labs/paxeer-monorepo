const tls = require('node:tls')
const net = require('node:net')
const fs = require('node:fs')
const options = {
  key: fs.readFileSync('server.key'),
  cert: fs.readFileSync('server.crt'),
}
for (const port of [18401, 18402, 18403, 18404, 18407, 18408]) {
  tls
    .createServer(options, (client) => {
      const server = net.connect(port, '127.0.0.1')
      client.on('error', () => server.destroy())
      server.on('error', () => client.destroy())
      server.pipe(client).pipe(server)
    })
    .listen(port, '127.0.0.2')
}
