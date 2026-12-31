import {client as native, methods, RequestError} from '@agentclientprotocol/sdk';
export * from '@agentclientprotocol/sdk';

// Fail the local SDK write queue before handing session/new to the
// adapter's outgoing transport. The actual peer has already proved A absent.
export function client() {
  const app = native();
  const connect = app.connect.bind(app);
  app.connect = stream => {
    let absent = false;
    const outgoing = new WritableStream({
      async write(message) {
        if (absent && message.method === methods.agent.session.new) {
          throw new Error('fixture local outbound queue unavailable before new handoff');
        }
        const writer = stream.writable.getWriter();
        try { await writer.write(message); } finally { writer.releaseLock(); }
      },
      close: () => stream.writable.close(),
      abort: reason => stream.writable.abort(reason),
    });
    const connection = connect({...stream, writable:outgoing});
    const call = connection.agent.request.bind(connection.agent);
    connection.agent.request = async (method, params, options) => {
      try { return await call(method, params, options); }
      catch (error) {
        if (method === methods.agent.session.resume && error instanceof RequestError &&
            error.code === -32002 && error.data?.sessionId === params.sessionId) absent = true;
        throw error;
      }
    };
    return connection;
  };
  return app;
}
