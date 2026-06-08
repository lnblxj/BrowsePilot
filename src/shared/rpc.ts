import type { JsonValue } from "./protocol.js";

export interface RpcRequest {
  jsonrpc: "2.0";
  id: string;
  method: string;
  params?: Record<string, JsonValue> | undefined;
}

export interface RpcSuccess {
  jsonrpc: "2.0";
  id: string;
  result: JsonValue | undefined;
}

export interface RpcFailure {
  jsonrpc: "2.0";
  id: string;
  error: {
    code: number;
    message: string;
    data?: JsonValue;
  };
}

export type RpcResponse = RpcSuccess | RpcFailure;

export const rpcErrorCodes = {
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
  forbidden: -32001
} as const;
