/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface Window {
  AMap?: any;
  _AMapSecurityConfig?: { securityJsCode: string };
  BMapGL?: any;
  TMap?: any;
}
