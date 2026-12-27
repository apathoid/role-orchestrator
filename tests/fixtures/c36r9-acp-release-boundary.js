import { client as sdkClient, methods, RequestError } from '@agentclientprotocol/sdk';
export * from '@agentclientprotocol/sdk';

// Drop the local transport after the real SDK receives the peer's
// session-not-found reply, before the adapter observes that reply.
export function client() {
  const app = sdkClient();
  const connect = app.connect.bind(app);
  app.connect = stream => {
    const connection = connect(stream);
    const request = connection.agent.request.bind(connection.agent);
    connection.agent.request = async (method, params, options) => {
      try {
        return await request(method, params, options);
      } catch (error) {
        if (method === methods.agent.session.resume && error instanceof RequestError &&
            error.code === -32002 && error.data?.sessionId === params.sessionId) {
          connection.close(new Error('fixture transport disconnected after release evidence'));
        }
        throw error;
      }
    };
    return connection;
  };
  return app;
}
