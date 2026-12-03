import request from 'supertest';
import app from '../src/server.js';

describe('API security and validation', () => {
  it('serves a health check with Helmet and rate-limit headers', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, service: 'daymark-api' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['ratelimit-limit']).toBeDefined();
  });

  it('requires a bearer token for finance routes', async () => {
    const response = await request(app).get('/api/transactions');
    expect(response.status).toBe(401);
    expect(response.body.error).toMatch(/sign in/i);
  });

  it('rejects invalid bearer tokens on protected routes', async () => {
    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(response.status).toBe(401);
    expect(response.body.error).toMatch(/expired|sign in/i);
  });

  it('rejects invalid registration input before database access', async () => {
    const response = await request(app).post('/api/auth/register').send({ email: 'not-an-email', password: 'short' });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Please check your details.');
  });

  it('rejects invalid login input before database access', async () => {
    const response = await request(app).post('/api/auth/login').send({ email: 'bad-email', password: '' });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Enter a valid email and password.');
  });

  it('returns 400 on malformed JSON payloads', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Malformed JSON request.');
  });
});
