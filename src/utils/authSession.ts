/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AuthPrincipalType, SuperAdminProfile } from '../types';

const AUTH_TOKEN_KEY = 'pathoxpert_auth_token_v1';
const AUTH_PRINCIPAL_KEY = 'pathoxpert_principal_type_v1';
const SUPER_ADMIN_PROFILE_KEY = 'pathoxpert_super_admin_v1';

export function getAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || sessionStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null, remember: boolean = true): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
    if (token) {
      (remember ? localStorage : sessionStorage).setItem(AUTH_TOKEN_KEY, token);
    }
  } catch {}
}

export function getStoredPrincipalType(): AuthPrincipalType | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = localStorage.getItem(AUTH_PRINCIPAL_KEY) || sessionStorage.getItem(AUTH_PRINCIPAL_KEY);
    return val === 'super_admin' || val === 'user' ? val : null;
  } catch {
    return null;
  }
}

export function setStoredPrincipalType(type: AuthPrincipalType | null, remember: boolean = true): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(AUTH_PRINCIPAL_KEY);
    sessionStorage.removeItem(AUTH_PRINCIPAL_KEY);
    if (type) {
      (remember ? localStorage : sessionStorage).setItem(AUTH_PRINCIPAL_KEY, type);
    }
  } catch {}
}

export function getStoredSuperAdmin(): SuperAdminProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SUPER_ADMIN_PROFILE_KEY) || sessionStorage.getItem(SUPER_ADMIN_PROFILE_KEY);
    return raw ? (JSON.parse(raw) as SuperAdminProfile) : null;
  } catch {
    return null;
  }
}

export function setStoredSuperAdmin(profile: SuperAdminProfile | null, remember: boolean = true): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(SUPER_ADMIN_PROFILE_KEY);
    sessionStorage.removeItem(SUPER_ADMIN_PROFILE_KEY);
    if (profile) {
      (remember ? localStorage : sessionStorage).setItem(SUPER_ADMIN_PROFILE_KEY, JSON.stringify(profile));
    }
  } catch {}
}

export function clearAllAuthStorage(): void {
  setAuthToken(null);
  setStoredPrincipalType(null);
  setStoredSuperAdmin(null);
}

export function getAuthHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra || {});
  const token = getAuthToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return headers;
}

export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = getAuthHeaders(init.headers);
  return fetch(input, {
    ...init,
    headers,
  });
}
