import type { PluginRpcContract } from "@getpaseo/plugin";
import * as pluginClient from "@getpaseo/plugin/client";
import { useRpc as useLocalRpc } from "@getpaseo/plugin/client";
import { useCallback } from "react";
import type { ZodType, input as ZodInput, output as ZodOutput } from "zod";
import { performanceLog } from "./metrics";

// SDK hooks resolve their own host context, independently of the contribution client.
export const useRpc: typeof useLocalRpc = (contract) => {
  const call = useLocalRpc(contract);
  return useCallback((input: Parameters<typeof call>[0]) =>
    performanceLog.measure(contract.name, () => call(input)), [call, contract]);
};

export type HostRpcCaller<InputSchema extends ZodType, OutputSchema extends ZodType> = (
  serverId: string,
  input: ZodInput<InputSchema>,
) => Promise<ZodOutput<OutputSchema>>;

// Older hosts only provide installation-scoped RPCs (`useRpc`); Paseo 0.20+ adds `useHostRpc`.
export function useHostRpc<InputSchema extends ZodType, OutputSchema extends ZodType>(
  contract: PluginRpcContract<InputSchema, OutputSchema>,
): HostRpcCaller<InputSchema, OutputSchema> | null {
  const raw = "useHostRpc" in pluginClient && typeof pluginClient.useHostRpc === "function"
    ? (pluginClient.useHostRpc as (rpc: PluginRpcContract<InputSchema, OutputSchema>) => HostRpcCaller<InputSchema, OutputSchema> | undefined)(contract)
    : undefined;
  const wrapped = useCallback(
    (serverId: string, input: ZodInput<InputSchema>) =>
      performanceLog.measure(contract.name, () => raw!(serverId, input)),
    [raw, contract],
  );
  return raw ? wrapped : null;
}

