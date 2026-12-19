import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';

// Each handle owns one PostgreSQL session so synchronous transaction callbacks
// and nested savepoints use the same connection as their statements.
export class PostgresDatabase {
  constructor(schema = 'main') {
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    this.signal = new Int32Array(new SharedArrayBuffer(4));
    this.worker = new Worker(new URL('./worker.js', import.meta.url), {
      workerData: { schema, port: port2, signal: this.signal }, transferList: [port2],
      execArgv: [],
    });
    this.depth = 0;
    this.call('init');
    this.worker.unref();
    this.port.unref();
  }

  call(method, sql, args = []) {
    Atomics.store(this.signal, 0, 0);
    this.port.postMessage({ method, sql, args });
    if (Atomics.wait(this.signal, 0, 0, 60000) === 'timed-out') {
      this.close();
      throw new Error('PostgreSQL session timed out');
    }
    const { message } = receiveMessageOnPort(this.port);
    if (message.error) throw Object.assign(new Error(message.error), { code: message.code });
    return message.value;
  }

  prepare(sql) {
    return Object.fromEntries(['all', 'get', 'run'].map(method =>
      [method, (...args) => this.call(method, sql, args)]));
  }

  exec(sql) { this.call('exec', sql); }

  pragma(sql) { return this.prepare('PRAGMA ' + sql).all(); }

  lockWarehouse(companyId) {
    this.prepare('SELECT pg_advisory_xact_lock(?)').get(companyId);
  }

  transaction(callback) {
    const run = (...args) => {
      const level = this.depth;
      this.exec(level ? 'SAVEPOINT nested_' + level : 'BEGIN');
      this.depth++;
      try {
        const result = callback(...args);
        this.exec(level ? 'RELEASE SAVEPOINT nested_' + level : 'COMMIT');
        return result;
      } catch (error) {
        this.exec(level ? 'ROLLBACK TO SAVEPOINT nested_' + level : 'ROLLBACK');
        throw error;
      } finally { this.depth--; }
    };
    run.immediate = run;
    return run;
  }

  close() { this.port.close(); this.worker.terminate(); }
}
