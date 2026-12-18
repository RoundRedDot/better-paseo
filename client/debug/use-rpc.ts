import { useRpc as useHostRpc } from "@getpaseo/plugin/client";
import { useCallback } from "react";
import { performanceLog } from "./metrics";

// SDK hooks resolve their own host context, independently of the contribution client.
export const useRpc: typeof useHostRpc = (contract) => {
  const call = useHostRpc(contract);
  return useCallback((input: Parameters<typeof call>[0]) =>
    performanceLog.measure(contract.name, () => call(input)), [call, contract]);
};
