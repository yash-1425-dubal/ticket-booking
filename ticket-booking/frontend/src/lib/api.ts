const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL?.trim();
const API_URL = (configuredApiUrl || (
  process.env.NODE_ENV === 'development' ? 'http://localhost:4000/api' : ''
)).replace(/\/+$/, '');
const REQUEST_TIMEOUT_MS = 15_000;

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  idempotencyKey?: string;
}

class ApiClient {
  private token: string | null = null;
  private refreshPromise: Promise<string | null> | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      this.token = localStorage.getItem('accessToken');
    }
  }

  setToken(token: string | null) {
    this.token = token;
    if (token) {
      localStorage.setItem('accessToken', token);
    } else {
      localStorage.removeItem('accessToken');
    }
  }

  getToken() {
    return this.token;
  }

  private async fetchResponse(url: string, init: RequestInit) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const text = await response.text();
      let data: any = null;
      let invalidJson = false;

      if (text.trim()) {
        try {
          data = JSON.parse(text);
        } catch {
          invalidJson = true;
        }
      }

      return { response, data, invalidJson };
    } catch {
      if (controller.signal.aborted) {
        throw new Error('The request timed out. Please try again.');
      }
      throw new Error('The booking server did not respond. Please check your connection and try again.');
    } finally {
      clearTimeout(timeout);
    }
  }

  private async refreshAccessToken(): Promise<string | null> {
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = (async () => {
      const refreshToken = localStorage.getItem('refreshToken');
      if (!refreshToken) return null;

      try {
        const { response, data, invalidJson } = await this.fetchResponse(`${API_URL}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
        if (!invalidJson && response.ok && data?.success && data.data?.accessToken && data.data?.refreshToken) {
          this.setToken(data.data.accessToken);
          localStorage.setItem('refreshToken', data.data.refreshToken);
          return data.data.accessToken;
        }
      } catch {}
      this.logout();
      return null;
    })();

    const result = await this.refreshPromise;
    this.refreshPromise = null;
    return result;
  }

  private async request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    if (!API_URL) {
      throw new Error('NEXT_PUBLIC_API_URL is not configured for this deployment.');
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...options.headers,
    };

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }

    let result = await this.fetchResponse(`${API_URL}${endpoint}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    // Auto-refresh on 401
    if (result.response.status === 401 && endpoint !== '/auth/refresh' && endpoint !== '/auth/login') {
      const newToken = await this.refreshAccessToken();
      if (newToken) {
        headers['Authorization'] = `Bearer ${newToken}`;
        result = await this.fetchResponse(`${API_URL}${endpoint}`, {
          method: options.method || 'GET',
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        });
      }
    }

    const { response, data, invalidJson } = result;
    if (invalidJson) {
      throw new Error(response.ok
        ? 'The server returned an invalid response.'
        : `Request failed (${response.status}).`);
    }

    if (!response.ok) {
      throw new Error(data?.message || `Request failed (${response.status}).`);
    }

    return data;
  }

  get<T>(endpoint: string) {
    return this.request<T>(endpoint);
  }

  post<T>(endpoint: string, body?: unknown, idempotencyKey?: string) {
    return this.request<T>(endpoint, { method: 'POST', body, idempotencyKey });
  }

  patch<T>(endpoint: string, body?: unknown) {
    return this.request<T>(endpoint, { method: 'PATCH', body });
  }

  put<T>(endpoint: string, body?: unknown) {
    return this.request<T>(endpoint, { method: 'PUT', body });
  }

  delete<T>(endpoint: string) {
    return this.request<T>(endpoint, { method: 'DELETE' });
  }

  // Auth helpers
  async login(email: string, password: string) {
    const result = await this.post<{
      success: boolean;
      data: { user: any; accessToken: string; refreshToken: string };
    }>('/auth/login', { email, password });
    this.setToken(result.data.accessToken);
    localStorage.setItem('refreshToken', result.data.refreshToken);
    return result.data;
  }

  async register(name: string, email: string, password: string, role = 'CUSTOMER') {
    const result = await this.post<{
      success: boolean;
      data: { user: any; accessToken: string; refreshToken: string };
    }>('/auth/register', { name, email, password, role });
    this.setToken(result.data.accessToken);
    localStorage.setItem('refreshToken', result.data.refreshToken);
    return result.data;
  }

  async getMe() {
    return this.get<{ success: boolean; data: { user: any } }>('/auth/me');
  }

  logout() {
    this.setToken(null);
    localStorage.removeItem('refreshToken');
  }
}

export const api = new ApiClient();
