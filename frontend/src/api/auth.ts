import { get, post } from './client'
import type { Health, Session, User } from './types'

export const login = (email: string, password: string) => post<Session>('/auth/login', { email, password })
export const register = (b: { email: string; password: string; name: string; organisation: string }) => post<Session>('/auth/register', b)
export const demo = () => post<Session>('/auth/demo')
export const logout = () => post<void>('/auth/logout')
export const members = () => get<Pick<User, 'id' | 'name' | 'email' | 'role'>[]>('/auth/users')
export const health = () => get<Health>('/system/health')
