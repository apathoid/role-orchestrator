import { ndJsonStream as sdkStream } from '@agentclientprotocol/sdk';
export * from '@agentclientprotocol/sdk';

// Keep the real SDK receiver and simulate a failed write to its byte transport.
export function ndJsonStream(_output, input) {
  return sdkStream(new WritableStream({
    write() {
      throw Object.assign(new Error('fixture broken pipe'), {code: 'EPIPE'});
    },
  }), input);
}
