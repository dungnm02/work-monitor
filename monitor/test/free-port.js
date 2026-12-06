'use strict';
// A port the OS says is free right now. A random pick can land in a Windows reserved range
// (Hyper-V / WinNAT, see `netsh int ipv4 show excludedportrange`) and the server exits with EACCES.
const net = require('net');

/** @returns {Promise<number>} */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

module.exports = { freePort };
