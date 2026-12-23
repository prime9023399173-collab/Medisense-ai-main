import { SignJWT, jwtVerify } from 'jose';
import { env } from '../config/env.js';

export interface AuthTokenPayload {
  sub: string;         // userId inside the hospital DB
  hospitalId: string;  // verified hospital tenant ID (authoritative DB selector)
  role: string;
  sessionId: string;
  jti: string;
  email: string;
  fullName: string;
}

const getSecretKey = () => new TextEncoder().encode(env.jwtSecret);

export async function signAuthToken(payload: AuthTokenPayload): Promise<string> {
  return new SignJWT({
    hospitalId: payload.hospitalId,
    role: payload.role,
    sessionId: payload.sessionId,
    email: payload.email,
    fullName: payload.fullName,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.sub)
    .setJti(payload.jti)
    .setIssuer(env.jwtIssuer)
    .setIssuedAt()
    .setExpirationTime(`${env.jwtExpiresInSeconds}s`)
    .sign(getSecretKey());
}

export async function verifyAuthToken(token: string): Promise<AuthTokenPayload> {
  const { payload } = await jwtVerify(token, getSecretKey(), {
    issuer: env.jwtIssuer,
    algorithms: ['HS256'],
  });
  if (!payload.sub || !payload.hospitalId || !payload.role || !payload.sessionId || !payload.jti) {
    throw new Error('Malformed auth token claims');
  }
  return {
    sub: String(payload.sub),
    hospitalId: String(payload.hospitalId),
    role: String(payload.role),
    sessionId: String(payload.sessionId),
    jti: String(payload.jti),
    email: String(payload.email || ''),
    fullName: String(payload.fullName || ''),
  };
}
