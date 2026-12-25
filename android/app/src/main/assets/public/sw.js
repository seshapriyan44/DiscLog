/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "9d3c360caad771e4d4d5c5404ce01103"
  }, {
    "url": "pwa-512x512.png",
    "revision": "9f9a24e6ddfc3b9d175e77a85b598476"
  }, {
    "url": "pwa-192x192.png",
    "revision": "6a493422f78eca0d3e1768197c9a2521"
  }, {
    "url": "index.html",
    "revision": "dfb4d8eb9f4f3d8da8978d30b4259012"
  }, {
    "url": "icon.svg",
    "revision": "35a39b044703bb2a386b21d1b8f0d900"
  }, {
    "url": "favicon.ico",
    "revision": "fc13ddfe159d5a3fc6cf19f28a7dd2dd"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "31d2718f875bd64c68c36eb5142439c0"
  }, {
    "url": "assets/workbox-window.prod.es5-XocebZZQ.js",
    "revision": null
  }, {
    "url": "assets/web-iNrsn3Kw.js",
    "revision": null
  }, {
    "url": "assets/web-HxbN9_rJ.js",
    "revision": null
  }, {
    "url": "assets/web-Dud2nAhP.js",
    "revision": null
  }, {
    "url": "assets/web-CD5yVsIH.js",
    "revision": null
  }, {
    "url": "assets/web-BhnigsGc.js",
    "revision": null
  }, {
    "url": "assets/index-Bju2lAxr.css",
    "revision": null
  }, {
    "url": "assets/index-BXbTnX4y.js",
    "revision": null
  }, {
    "url": "assets/esm-CbtZoFVd.js",
    "revision": null
  }, {
    "url": "assets/aistudio/image_d143442b.png",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "31d2718f875bd64c68c36eb5142439c0"
  }, {
    "url": "icon.svg",
    "revision": "35a39b044703bb2a386b21d1b8f0d900"
  }, {
    "url": "pwa-192x192.png",
    "revision": "6a493422f78eca0d3e1768197c9a2521"
  }, {
    "url": "pwa-512x512.png",
    "revision": "9f9a24e6ddfc3b9d175e77a85b598476"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "9d3c360caad771e4d4d5c5404ce01103"
  }, {
    "url": "manifest.webmanifest",
    "revision": "4b99e0151fccd4900cf6020c4532a27f"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("/index.html"), {
    denylist: [/^\/api\//]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-stylesheets",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-webfonts",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 20,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/(?:coverartarchive\.org|.*archive\.org|i\.scdn\.co|is\d+-ssl\.mzstatic\.com)\/.*/i, new workbox.CacheFirst({
    "cacheName": "album-artwork-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 250,
      maxAgeSeconds: 2592000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
