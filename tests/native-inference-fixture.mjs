import assert from "node:assert/strict";
import { TextEncoder } from "node:util";

// Synthetic Gecko boundary. A handler receives data only when asyncOpen runs.
export function nativeInferenceFixture(
  handle,
  { unsafe = false, offline = false } = {},
) {
  const interfaces = {
    nsILoadInfo: {
      SEC_ALLOW_CROSS_ORIGIN_SEC_CONTEXT_IS_NULL: 8,
      SEC_COOKIES_OMIT: 96,
    },
    nsIContentPolicy: { TYPE_OTHER: 1 },
    nsIRequest: { LOAD_ANONYMOUS: 1, LOAD_BYPASS_CACHE: 2, INHIBIT_CACHING: 4 },
    nsIChannel: { LOAD_BYPASS_SERVICE_WORKER: 8 },
    nsIHttpChannel: "http",
    nsIHttpChannelInternal: "internal",
    nsIUploadChannel2: "upload",
    nsIStringInputStream: "string",
    nsIBinaryInputStream: "binary",
    nsIInterfaceRequestor: "requestor",
    nsIChannelEventSink: "sink",
    nsISupports: "supports",
  };
  const results = {
    NS_BINDING_ABORTED: 1,
    NS_ERROR_REDIRECT_LOOP: 2,
    NS_ERROR_CONNECTION_REFUSED: 3,
    NS_ERROR_NET_TIMEOUT: 4,
    NS_ERROR_OFFLINE: 5,
    NS_ERROR_PORT_ACCESS_NOT_ALLOWED: 6,
    NS_ERROR_NO_INTERFACE: 7,
  };
  const opened = [];
  const cancelled = [];
  const components = {
    interfaces,
    results,
    isSuccessCode: (result) => result === 0,
    classes: {
      "@mozilla.org/io/string-input-stream;1": {
        createInstance: () => ({
          setUTF8Data(data) {
            this.data = data;
          },
        }),
      },
      "@mozilla.org/binaryinputstream;1": {
        createInstance: () => ({
          setInputStream(bytes) {
            this.bytes = bytes;
          },
          readByteArray() {
            return this.bytes;
          },
        }),
      },
    },
  };
  const services = {
    io: {
      offline,
      newURI: (spec) => ({ spec }),
      newChannelFromURI(uri) {
        const options = {
          ...(unsafe ? {} : { bypassProxy: false }),
          allowAltSvc: true,
          allowHttp3: true,
          allowSpdy: true,
          beConservative: false,
          blockAuthPrompt: false,
          isProxyUsed: false,
        };
        const headers = {};
        let upload,
          stopped = false;
        const channel = {
          URI: uri,
          loadFlags: 0,
          requestMethod: "GET",
          redirectionLimit: 10,
          responseStatus: undefined,
          QueryInterface(type) {
            if (type === "internal") return options;
            return this;
          },
          setRequestHeader(header, value) {
            headers[header.toLowerCase()] = value;
          },
          explicitSetUploadStream(stream, contentType, _length, method) {
            upload = stream.data;
            headers["content-type"] = contentType;
            this.requestMethod = method;
          },
          cancel(code) {
            stopped = true;
            cancelled.push(code);
          },
          asyncOpen(listener) {
            assert.equal(options.bypassProxy, true);
            assert.equal(options.allowAltSvc, false);
            assert.equal(options.allowHttp3, false);
            assert.equal(options.allowSpdy, false);
            assert.equal(options.blockAuthPrompt, true);
            assert.equal(options.beConservative, true);
            assert.equal(this.redirectionLimit, 0);
            assert.equal(this.loadFlags, 15);
            const request = {
              url: uri.spec,
              method: this.requestMethod,
              headers,
              body: upload === undefined ? undefined : JSON.parse(upload),
            };
            opened.push(request);
            const response = handle(request);
            if (!response) return;
            if (response.redirect) {
              let decision;
              this.notificationCallbacks
                .getInterface({ equals: (iface) => iface === "sink" })
                .asyncOnChannelRedirect(
                  this,
                  { URI: { spec: response.redirect } },
                  0,
                  {
                    onRedirectVerifyCallback(status) {
                      decision = status;
                    },
                  },
                );
              assert.equal(decision, results.NS_ERROR_REDIRECT_LOOP);
              listener.onStopRequest(this, decision);
              return;
            }
            this.responseStatus = response.status;
            listener.onStartRequest(this);
            if (!stopped && response.body !== undefined) {
              const bytes = new TextEncoder().encode(
                JSON.stringify(response.body),
              );
              // Exercise streamed UTF-8 decoding across byte boundaries.
              for (let i = 0; !stopped && i < bytes.length; i += 17) {
                const part = bytes.slice(i, i + 17);
                listener.onDataAvailable(this, part, i, part.length);
              }
            }
            if (!stopped) listener.onStopRequest(this, response.error ?? 0);
          },
        };
        return channel;
      },
    },
    scriptSecurityManager: { getSystemPrincipal: () => ({}) },
  };
  return { components, services, opened, cancelled };
}
