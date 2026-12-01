// @ts-check
import { createContext, useContext } from "react";

export const RepositoryApi = createContext(
  /** @type {ReturnType<typeof import("./atlas-api.js").createRepositoryApi> | null} */ (
    null
  ),
);
export function useRepositoryApi() {
  const client = useContext(RepositoryApi);
  if (!client) throw Error("リポジトリが未選択です");
  return client;
}
