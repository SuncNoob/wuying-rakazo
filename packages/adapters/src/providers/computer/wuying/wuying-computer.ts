import { DEFAULT_COMPUTER_SCREEN } from "@rakazo/core";
import type { ComputerProviderDefinition } from "../../../computers/computer-provider-descriptor.js";

/** Wuying's own MCP gateway, the same address for every desktop. */
export const WUYING_MCP_URL = "https://mcp.wuying.aliyun.com/mcp";

export const wuyingComputer: ComputerProviderDefinition = {
  capabilities: {
    terminal: false,
    inPlaceUpdate: false,
    nativeShell: true,
    runsOnUserMachine: false,
    screen: DEFAULT_COMPUTER_SCREEN,
    serverHomeMount: "never",
    serverOwnsStoredTeamHome: false,
    storedHomeIsBackup: true,
  },
  env: {
    wuyingAccessKeyId: { name: "WUYING_ACCESS_KEY_ID", required: true },
    wuyingAccessKeySecret: { name: "WUYING_ACCESS_KEY_SECRET", required: true },
    wuyingRegionId: { name: "WUYING_REGION_ID" },
    wuyingDesktopId: { name: "WUYING_DESKTOP_ID", required: true },
    wuyingEndUserId: { name: "WUYING_END_USER_ID", required: true },
    wuyingMcpUrl: { name: "WUYING_MCP_URL" },
    wuyingMcpToken: { name: "WUYING_MCP_TOKEN" },
  },
  settings: {
    displayName: "Wuying",
    perAccount: true,
    fields: [
      { key: "desktopId", option: "wuyingDesktopId", label: "Desktop ID", kind: "text" },
      { key: "endUserId", option: "wuyingEndUserId", label: "End user ID", kind: "text" },
      { key: "regionId", option: "wuyingRegionId", label: "Region", kind: "text" },
      { key: "accessKeyId", option: "wuyingAccessKeyId", label: "AccessKey ID", kind: "secret" },
      {
        key: "accessKeySecret",
        option: "wuyingAccessKeySecret",
        label: "AccessKey secret",
        kind: "secret",
      },
      // Wuying's own gateway and a token issued for the end user replaced these two.
      {
        key: "mcpUrl",
        option: "wuyingMcpUrl",
        label: "MCP gateway URL",
        kind: "url",
        retired: true,
      },
      {
        key: "mcpToken",
        option: "wuyingMcpToken",
        label: "MCP token",
        kind: "secret",
        destination: "mcpUrl",
        retired: true,
      },
    ],
    validate(values) {
      if (values.regionId && !/^[a-z]+(-[a-z0-9]+)+$/.test(values.regionId))
        throw new Error("Invalid region");
    },
    async verifyConnection(values, signal) {
      const [{ WuyingOpenApi }, { wuyingGateway, detectWuyingPlatform }] = await Promise.all([
        import("./wuying-openapi.js"),
        import("./wuying-sandbox.js"),
      ]);
      const settings = {
        accessKeyId: values.accessKeyId!,
        accessKeySecret: values.accessKeySecret!,
        regionId: values.regionId || "cn-hangzhou",
        desktopId: values.desktopId!,
        endUserId: values.endUserId!,
      };
      const control = new WuyingOpenApi(settings);
      const status = await control.desktopStatus(settings.desktopId, signal);
      if (status === null) throw new Error("Desktop unavailable");
      await control.authCode(settings.endUserId, signal);
      // The same question a computer asks first, so a desktop it could not use fails here.
      // Either way the end user's gateway token is read, and issued when there is none.
      if (status === "Running")
        await detectWuyingPlatform(wuyingGateway(settings, control), signal);
      else await control.gatewayToken(settings.desktopId, settings.endUserId, signal);
    },
    mcpGateway: {
      endpoint: WUYING_MCP_URL,
      async token(values, signal) {
        const { WuyingOpenApi } = await import("./wuying-openapi.js");
        const control = new WuyingOpenApi({
          accessKeyId: values.accessKeyId!,
          accessKeySecret: values.accessKeySecret!,
          regionId: values.regionId || "cn-hangzhou",
        });
        return control.gatewayToken(values.desktopId!, values.endUserId!, signal);
      },
      // The gateway's own tools only list and run the desktop's, so bots get the desktop's.
      tools(values) {
        const desktopId = values.desktopId!;
        return {
          async list(gateway, signal) {
            const { listWuyingDesktopTools } = await import("./wuying-gateway.js");
            return listWuyingDesktopTools(gateway, desktopId, signal);
          },
          async call(gateway, name, args, signal) {
            const { callWuyingDesktopTool } = await import("./wuying-gateway.js");
            return callWuyingDesktopTool(gateway, desktopId, name, args, signal);
          },
        };
      },
    },
  },
  async create(opts) {
    const { WuyingSandboxProvider } = await import("./wuying-sandbox.js");
    return WuyingSandboxProvider.fromOptions({
      accessKeyId: opts.wuyingAccessKeyId!,
      accessKeySecret: opts.wuyingAccessKeySecret!,
      regionId: opts.wuyingRegionId,
      desktopId: opts.wuyingDesktopId!,
      endUserId: opts.wuyingEndUserId!,
      mcpUrl: opts.wuyingMcpUrl,
      mcpToken: opts.wuyingMcpToken,
      referenceInUse: opts.referenceInUse,
    });
  },
};
