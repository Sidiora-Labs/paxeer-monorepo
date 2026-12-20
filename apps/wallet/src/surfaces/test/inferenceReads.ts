import { readFileSync } from 'node:fs';
import path from 'node:path';
import { abiSelector } from '@sidioralabs/layerx-sdk/browser';
import { RecordedSurfaceChain } from './recordedReceipts';

export function inferenceRead(name: string): unknown {
  return (
    JSON.parse(
      readFileSync(
        path.resolve(__dirname, `../../../../../tools/ui-check/surfaces/wallet/rpc-${name}.json`),
        'utf8'
      )
    ) as { result: unknown }
  ).result;
}

export class InferenceReadChain extends RecordedSurfaceChain {
  peer: unknown = inferenceRead('inference-peer');
  peerUnavailable = false;
  override async request(args: Parameters<RecordedSurfaceChain['request']>[0]): Promise<unknown> {
    const params = Array.isArray(args.params) ? args.params : [];
    if (args.method === 'px_resolveAccount') {
      this.methods.push(args.method);
      return inferenceRead('resolve-account');
    }
    if (args.method === 'px_getInferenceRooms') {
      this.methods.push(args.method);
      return inferenceRead('inference-rooms');
    }
    if (args.method === 'px_getInferencePeer') {
      this.methods.push(args.method);
      if (this.peerUnavailable) throw new Error('Inference peer read is unavailable.');
      return this.peer;
    }
    const call = params[0];
    if (
      args.method === 'eth_call' &&
      typeof call === 'object' &&
      call !== null &&
      'data' in call &&
      typeof call.data === 'string' &&
      call.data.startsWith(abiSelector('getLayerXDid(address)'))
    ) {
      this.methods.push(args.method);
      return inferenceRead('did');
    }
    return super.request(args);
  }
}
