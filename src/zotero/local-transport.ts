import { InferenceTransportError, type Transport } from "../llm/client.ts";
import { trustedBase, type ModelSettings } from "../llm/settings.ts";

interface Channel {
  URI: { spec: string };
  loadFlags: number;
  requestMethod: string;
  redirectionLimit: number;
  responseStatus: number;
  notificationCallbacks: unknown;
  QueryInterface(type: unknown): unknown;
  setRequestHeader(name: string, value: string, merge: boolean): void;
  asyncOpen(listener: {
    onStartRequest(): void;
    onDataAvailable(
      request: unknown,
      input: unknown,
      offset: number,
      count: number,
    ): void;
    onStopRequest(request: unknown, status: number): void;
  }): void;
  cancel(status: number): void;
}
interface ChannelOptions {
  bypassProxy: boolean;
  allowAltSvc: boolean;
  allowHttp3: boolean;
  allowSpdy: boolean;
  beConservative: boolean;
  blockAuthPrompt: boolean;
  readonly isProxyUsed: boolean;
}
interface NativeComponents {
  classes: Record<string, { createInstance(type: unknown): unknown }>;
  interfaces: {
    nsILoadInfo: {
      SEC_ALLOW_CROSS_ORIGIN_SEC_CONTEXT_IS_NULL: number;
      SEC_COOKIES_OMIT: number;
    };
    nsIContentPolicy: { TYPE_OTHER: number };
    nsIRequest: {
      LOAD_ANONYMOUS: number;
      LOAD_BYPASS_CACHE: number;
      INHIBIT_CACHING: number;
    };
    nsIChannel: { LOAD_BYPASS_SERVICE_WORKER: number };
    nsIHttpChannel: unknown;
    nsIHttpChannelInternal: unknown;
    nsIUploadChannel2: unknown;
    nsIStringInputStream: unknown;
    nsIBinaryInputStream: unknown;
    nsIInterfaceRequestor: unknown;
    nsIChannelEventSink: unknown;
    nsISupports: unknown;
  };
  results: Record<string, number>;
  isSuccessCode(status: number): boolean;
}
interface NativeServices {
  io: {
    newChannelFromURI(
      uri: unknown,
      node: null,
      principal: unknown,
      triggering: null,
      flags: number,
      type: number,
    ): { QueryInterface(type: unknown): unknown };
    newURI(url: string): unknown;
    offline: boolean;
  };
  scriptSecurityManager: { getSystemPrincipal(): unknown };
}
declare const Components: NativeComponents;
declare const Services: NativeServices;

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
function nativeError(
  status: number,
  results: Record<string, number>,
): InferenceTransportError {
  if (status === results.NS_ERROR_REDIRECT_LOOP)
    return new InferenceTransportError(
      "Inference redirect blocked. Enter the direct API base URL.",
      true,
    );
  if (status === results.NS_ERROR_CONNECTION_REFUSED)
    return new InferenceTransportError(
      "Inference connection refused. Check that the server is running on the configured address and port.",
    );
  if (status === results.NS_ERROR_NET_TIMEOUT)
    return new InferenceTransportError(
      "Inference connection timed out. Check server reachability or increase the request timeout.",
    );
  if (status === results.NS_ERROR_OFFLINE)
    return new InferenceTransportError("Zotero networking is offline.");
  if (status === results.NS_ERROR_PORT_ACCESS_NOT_ALLOWED)
    return new InferenceTransportError(
      "The configured port is blocked by Gecko. Choose an allowed server port.",
      true,
    );
  if (((status >>> 16) & 0x1fff) === 0x5a)
    return new InferenceTransportError(
      "HTTPS negotiation failed. Check the certificate, IP address and server TLS configuration.",
    );
  return new InferenceTransportError(
    "Inference request failed. Check the server, address, port and HTTPS certificate.",
  );
}

export function zoteroTransport(
  settings: Pick<ModelSettings, "apiBaseURL" | "trustedEndpoint">,
  token?: string,
  native?: { components: NativeComponents; services: NativeServices },
  operation: "chat" | "embeddings" = "chat",
): Transport {
  const base = trustedBase(settings.apiBaseURL, settings.trustedEndpoint);
  if (
    token !== undefined &&
    (!/^[A-Za-z0-9._~+/-]+=*$/u.test(token) || token.length > 4096)
  )
    throw new Error("Invalid Bearer token.");
  return async (method, url, body, timeout, cancel) => {
    cancel.check();
    if (
      !(
        (method === "GET" && url === base + "/models") ||
        (method === "POST" &&
          url ===
            base +
              (operation === "embeddings"
                ? "/embeddings"
                : "/chat/completions"))
      )
    )
      throw new InferenceTransportError(
        "Inference request blocked because its destination differs from the saved connection.",
        true,
      );
    let components: NativeComponents;
    let services: NativeServices;
    let channel: Channel;
    try {
      components = native?.components ?? Components;
      services = native?.services ?? Services;
      const ci = components.interfaces;
      if (services.io.offline)
        throw new InferenceTransportError("Zotero networking is offline.");
      const uri = services.io.newURI(url);
      channel = services.io
        .newChannelFromURI(
          uri,
          null,
          services.scriptSecurityManager.getSystemPrincipal(),
          null,
          ci.nsILoadInfo.SEC_ALLOW_CROSS_ORIGIN_SEC_CONTEXT_IS_NULL |
            ci.nsILoadInfo.SEC_COOKIES_OMIT,
          ci.nsIContentPolicy.TYPE_OTHER,
        )
        .QueryInterface(ci.nsIHttpChannel) as Channel;
      const internal = channel.QueryInterface(
        ci.nsIHttpChannelInternal,
      ) as ChannelOptions;
      // Gecko's per-channel proxy bypass is checked before proxy resolution.
      // Disable alternatives and connection coalescing before supplying data.
      if (
        typeof internal.bypassProxy !== "boolean" ||
        typeof internal.allowAltSvc !== "boolean" ||
        typeof internal.allowHttp3 !== "boolean" ||
        typeof internal.allowSpdy !== "boolean" ||
        typeof internal.beConservative !== "boolean" ||
        typeof internal.blockAuthPrompt !== "boolean" ||
        typeof internal.isProxyUsed !== "boolean"
      )
        throw new Error();
      internal.bypassProxy = true;
      internal.allowAltSvc = false;
      internal.allowHttp3 = false;
      internal.allowSpdy = false;
      internal.beConservative = true;
      internal.blockAuthPrompt = true;
      channel.redirectionLimit = 0;
      // Also veto internal channel replacements, such as a scheme upgrade.
      const callbacks = {
        getInterface(iid: { equals(type: unknown): boolean }) {
          return this.QueryInterface(iid);
        },
        QueryInterface(iid: { equals(type: unknown): boolean }) {
          if (
            [
              ci.nsIInterfaceRequestor,
              ci.nsIChannelEventSink,
              ci.nsISupports,
            ].some((type) => iid.equals(type))
          )
            return this;
          throw components.results.NS_ERROR_NO_INTERFACE;
        },
        asyncOnChannelRedirect(
          _from: unknown,
          _to: unknown,
          _flags: number,
          callback: { onRedirectVerifyCallback(status: number): void },
        ) {
          callback.onRedirectVerifyCallback(
            components.results.NS_ERROR_REDIRECT_LOOP!,
          );
        },
      };
      if (
        !Number.isInteger(components.results.NS_ERROR_REDIRECT_LOOP) ||
        !Number.isInteger(components.results.NS_ERROR_NO_INTERFACE) ||
        !ci.nsIChannelEventSink
      )
        throw new Error();
      channel.notificationCallbacks = callbacks;
      const flags = [
        ci.nsIRequest.LOAD_ANONYMOUS,
        ci.nsIRequest.LOAD_BYPASS_CACHE,
        ci.nsIRequest.INHIBIT_CACHING,
        ci.nsIChannel.LOAD_BYPASS_SERVICE_WORKER,
      ];
      if (flags.some((flag) => !Number.isInteger(flag) || flag === 0))
        throw new Error();
      channel.loadFlags |= flags.reduce((a, b) => a | b, 0);
      if (
        !internal.bypassProxy ||
        internal.allowAltSvc ||
        internal.allowHttp3 ||
        internal.allowSpdy ||
        !internal.beConservative ||
        !internal.blockAuthPrompt ||
        channel.redirectionLimit !== 0 ||
        !channel.notificationCallbacks ||
        channel.URI.spec !== url
      )
        throw new Error();
      channel.requestMethod = method;
      channel.setRequestHeader("Accept", "application/json", false);
      channel.setRequestHeader("Cache-Control", "no-store", false);
      if (token)
        channel.setRequestHeader("Authorization", `Bearer ${token}`, false);
      if (method === "POST") {
        const stream = components.classes[
          "@mozilla.org/io/string-input-stream;1"
        ]!.createInstance(ci.nsIStringInputStream) as {
          setUTF8Data(data: string): void;
        };
        stream.setUTF8Data(JSON.stringify(body));
        (
          channel.QueryInterface(ci.nsIUploadChannel2) as {
            explicitSetUploadStream(
              stream: unknown,
              contentType: string,
              length: number,
              method: string,
              hasHeaders: boolean,
            ): void;
          }
        ).explicitSetUploadStream(
          stream,
          "application/json",
          -1,
          "POST",
          false,
        );
      }
    } catch (error) {
      if (error instanceof InferenceTransportError) throw error;
      if (
        typeof error === "object" &&
        error &&
        "result" in error &&
        typeof error.result === "number" &&
        typeof Components !== "undefined" &&
        error.result === Components.results.NS_ERROR_PORT_ACCESS_NOT_ALLOWED
      )
        throw nativeError(error.result, Components.results);
      throw new InferenceTransportError(
        "Cannot assure direct Gecko networking for this endpoint. No request was sent.",
        true,
      );
    }
    const { results } = components;
    return new Promise((resolve, reject) => {
      let done = false;
      let status: number | undefined;
      let detach = () => {};
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let size = 0;
      let payload = "";
      const finish = () => {
        done = true;
        clearTimeout(timer);
        detach();
      };
      const fail = (message: InferenceTransportError) => {
        if (done) return;
        finish();
        try {
          channel.cancel(results.NS_BINDING_ABORTED!);
        } catch {
          /* Already closed. */
        }
        reject(message);
      };
      const timer = setTimeout(
        () =>
          fail(
            new InferenceTransportError(
              "Inference request timed out. Check the server or increase the request timeout.",
            ),
          ),
        timeout,
      );
      detach = cancel.listen(() =>
        fail(new InferenceTransportError("Inference request cancelled.")),
      );
      if (done) return;
      try {
        channel.asyncOpen({
          onStartRequest() {
            try {
              status = channel.responseStatus;
              const internal = channel.QueryInterface(
                components.interfaces.nsIHttpChannelInternal,
              ) as ChannelOptions;
              if (internal.isProxyUsed !== false || channel.URI.spec !== url)
                fail(
                  new InferenceTransportError(
                    "Unexpected inference network route. Response refused.",
                    true,
                  ),
                );
            } catch {
              if (status !== undefined)
                fail(
                  new InferenceTransportError(
                    "Cannot verify the inference response route.",
                    true,
                  ),
                );
            }
          },
          onDataAvailable(_request, input, _offset, count) {
            if (done) return;
            size += count;
            if (size > MAX_RESPONSE_BYTES) {
              fail(
                new InferenceTransportError(
                  "Inference API response exceeded the size limit.",
                  true,
                ),
              );
              return;
            }
            try {
              const stream = components.classes[
                "@mozilla.org/binaryinputstream;1"
              ]!.createInstance(components.interfaces.nsIBinaryInputStream) as {
                setInputStream(input: unknown): void;
                readByteArray(count: number): number[];
              };
              stream.setInputStream(input);
              payload += decoder.decode(
                Uint8Array.from(stream.readByteArray(count)),
                { stream: true },
              );
            } catch {
              fail(
                new InferenceTransportError(
                  "Inference API returned malformed UTF-8 data.",
                ),
              );
            }
          },
          onStopRequest(_request, result) {
            if (done) return;
            if (
              !components.isSuccessCode(result) &&
              !(status !== undefined && status >= 300)
            ) {
              fail(nativeError(result, results));
              return;
            }
            if (status === undefined) {
              fail(
                new InferenceTransportError(
                  "Inference API returned no HTTP status.",
                ),
              );
              return;
            }
            let body: unknown;
            // Do not expose server-controlled error content, which can echo protected inputs.
            if (status >= 200 && status < 300) {
              try {
                body = JSON.parse(payload + decoder.decode());
              } catch {
                /* The client reports a malformed response. */
              }
            }
            finish();
            resolve({ status, body });
          },
        });
      } catch (error) {
        fail(
          error &&
            typeof error === "object" &&
            "result" in error &&
            typeof error.result === "number"
            ? nativeError(error.result, results)
            : new InferenceTransportError("Inference request failed to open."),
        );
      }
    });
  };
}
