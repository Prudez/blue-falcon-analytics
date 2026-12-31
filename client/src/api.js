// client/src/api.js
//
// Fetch calls import their shapes from shared/contract.js rather than
// redefining them. The response is parsed through the contract's schema on
// arrival, so a drift between backend and frontend surfaces immediately in
// development instead of showing up as a silent undefined field.

import { contract } from "../../shared/contract.js";

const API_URL = import.meta.env.VITE_API_URL;

// The signed session token, when a password is configured server-side.
// localStorage survives reloads; the token self-expires server-side.
let authToken = localStorage.getItem("bfa_token");

export function setAuthToken(token) {
  authToken = token;
  if (token) localStorage.setItem("bfa_token", token);
  else localStorage.removeItem("bfa_token");
}

function authHeaders(extra = {}) {
  return authToken ? { ...extra, Authorization: `Bearer ${authToken}` } : extra;
}

async function getJson(endpoint) {
  const res = await fetch(`${API_URL}${endpoint.path}`, { headers: authHeaders() });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(body.message ?? `GET ${endpoint.path} failed`);
  }
  return endpoint.response.parse(body);
}

// Endpoints with a body (PATCH/POST). `params` fills :placeholders in the
// path; the body is validated against the contract before it is sent, so a
// malformed call fails here in development, not as a server 400.
async function sendJson(endpoint, params, body) {
  const path = endpoint.path.replace(/:(\w+)/g, (_, key) => encodeURIComponent(params[key]));
  const res = await fetch(`${API_URL}${path}`, {
    method: endpoint.method,
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(endpoint.request.parse(body)),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message ?? `${endpoint.method} ${path} failed`);
  }
  return endpoint.response.parse(data);
}

export const getHealth = () => getJson(contract.health);
export const getAuthStatus = () => getJson(contract.authStatus);
export const login = (password) => sendJson(contract.login, {}, { password });
export const getKpiSummary = () => getJson(contract.kpiSummary);
export const getListingsByStatus = () => getJson(contract.listingsByStatus);
export const getListingsByLocation = () => getJson(contract.listingsByLocation);
export const getPlatformPerformance = () => getJson(contract.platformPerformance);
export const getSalesOverTime = () => getJson(contract.salesOverTime);
export const getLeadFunnel = () => getJson(contract.leadFunnel);
export const getRevenueTrend = () => getJson(contract.revenueTrend);
export const getPriceBands = () => getJson(contract.priceBands);
export const getRecentLeads = () => getJson(contract.recentLeads);
export const listProperties = () => getJson(contract.listProperties);
export const createProperty = (body) => sendJson(contract.createProperty, {}, body);
export const updateProperty = (id, patch) => sendJson(contract.updateProperty, { id }, patch);
export const listPlatformLinks = () => getJson(contract.listPlatformLinks);
export const addPlatformLink = (body) => sendJson(contract.addPlatformLink, {}, body);
export const deletePlatformLink = (id) => sendJson(contract.deletePlatformLink, { id }, {});
export const createLead = (body) => sendJson(contract.createLead, {}, body);
export const getMarketingOverview = () => getJson(contract.marketingOverview);
export const syncInstagram = () => sendJson(contract.syncInstagram, {}, {});
export const syncFacebook = () => sendJson(contract.syncFacebook, {}, {});
export const getManualEntryState = () => getJson(contract.manualEntryState);
export const recordManualMetrics = (body) => sendJson(contract.recordManualMetrics, {}, body);
export const recordManualFollowers = (body) => sendJson(contract.recordManualFollowers, {}, body);

// Content Intelligence requests use the existing signed dashboard session.
async function contentRequest(path, method = "GET", body) {
  const res = await fetch(`${API_URL}/api/content${path}`, {
    method, headers: authHeaders(body ? {"Content-Type":"application/json"} : {}),
    ...(body ? {body:JSON.stringify(body)} : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message ?? "Content analytics service unavailable.");
  return data;
}
const queryString = params => new URLSearchParams(Object.entries(params).filter(([,v]) => v !== "" && v != null)).toString();
export const getContent = params => contentRequest("?" + queryString(params));
export const syncContent = (platform,cursor) => contentRequest("/sync","POST",{platform,cursor});
export const getContentHistory = (platform,id) => contentRequest("/history/"+encodeURIComponent(platform)+"/"+encodeURIComponent(id));
export const getContentAudience = params => contentRequest("/audience?"+queryString(params));
export const syncContentAudience = params => contentRequest("/audience","POST",params);
