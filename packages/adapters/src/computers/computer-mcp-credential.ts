import type { SecretStore } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import type { McpToolsBehindServer } from "../mcp/mcp-transport.js";
import type { ComputerMcpGateway, ComputerMcpToken } from "./computer-provider-descriptor.js";
import { computerProviderRegistry } from "./computer-provider-registry.js";
import { loadCloudComputer } from "./sandbox/configured-sandbox.js";

/** Why a saved cloud computer cannot sign a connected MCP server in. Safe to show. */
export class ComputerMcpCredentialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComputerMcpCredentialError";
  }
}

/** The MCP gateway a provider's saved computers can sign in to, when it has one. */
export function computerMcpGateway(provider: string): ComputerMcpGateway | undefined {
  return computerProviderRegistry.find((entry) => entry.id === provider)?.mcpGateway;
}

/** Whether two spellings, such as with and without a trailing slash, name one address. */
function sameEndpoint(left: string, right: string) {
  return URL.canParse(left) && URL.canParse(right) && new URL(left).href === new URL(right).href;
}

/** Whether `endpoint` is the gateway the provider issues tokens for. */
export function isComputerMcpEndpoint(provider: string, endpoint: string): boolean {
  const gateway = computerMcpGateway(provider);
  return gateway !== undefined && sameEndpoint(gateway.endpoint, endpoint);
}

/** What a connected server signs in to a provider's gateway with, and offers from there. */
export interface ComputerMcpSignIn extends ComputerMcpToken {
  /** The computer's own tools, when the gateway serves only tools for reaching it. */
  tools?: McpToolsBehindServer;
}

/**
 * The current bearer token of a saved cloud computer for its provider's MCP gateway. The token
 * is asked for, never stored, and only ever for the provider's own gateway: a server at any
 * other address gets none.
 */
export async function loadComputerMcpToken(
  prisma: PrismaClient,
  secrets: Pick<SecretStore, "load">,
  request: {
    computerId: string;
    /** The server's owner; an organization's server has none and may use shared computers only. */
    userId: string | null;
    endpoint: string;
  },
  signal: AbortSignal,
): Promise<ComputerMcpSignIn> {
  const computer = await loadCloudComputer(
    prisma,
    secrets,
    request.computerId,
    request.userId ?? "",
  );
  if (!computer?.settings)
    throw new ComputerMcpCredentialError("The cloud computer this server signs in with is gone");
  const gateway = computerMcpGateway(computer.settings.provider);
  if (!gateway || !sameEndpoint(gateway.endpoint, request.endpoint))
    throw new ComputerMcpCredentialError("This cloud computer cannot sign in to this server");
  signal.throwIfAborted();
  const { values } = computer.settings;
  const tools = gateway.tools?.(values);
  return { ...(await gateway.token(values, signal)), ...(tools ? { tools } : {}) };
}
