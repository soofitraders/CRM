import { NextAuthOptions } from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import bcrypt from 'bcryptjs'
import connectDB from '@/lib/db'
import User from '@/lib/models/User'
import { logger } from '@/lib/utils/performance'
import {
  MAX_FAILED_ATTEMPTS,
  LOCK_MINUTES,
  LOCKED_MESSAGE,
  unknownEmailThrottle,
  ipThrottle,
  clientIp,
} from '@/lib/security/loginThrottle'

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error('Email and password are required')
        }

        try {
          await connectDB()

          const email = credentials.email.toLowerCase()
          const ip = clientIp(req)
          const now = new Date()

          // Too many failures from one address
          if (ipThrottle.isLocked(ip)) {
            throw new Error(LOCKED_MESSAGE)
          }

          // Use select to only fetch needed fields for better performance
          const user: any = await User.findOne({ email })
            .select('_id name email role status passwordHash +failedLoginAttempts +lockUntil')
            .lean()

          if (!user) {
            // Unknown email: count it too, so the answer never reveals whether an account exists
            if (unknownEmailThrottle.isLocked(email)) throw new Error(LOCKED_MESSAGE)
            unknownEmailThrottle.fail(email)
            ipThrottle.fail(ip)
            // Same answer a real account gives on the failed attempt that locks it
            if (unknownEmailThrottle.isLocked(email)) throw new Error(LOCKED_MESSAGE)
            throw new Error('Invalid email or password')
          }

          // Locked account: refuse even the correct password until the lock has expired
          if (user.lockUntil && new Date(user.lockUntil) > now) {
            throw new Error(LOCKED_MESSAGE)
          }

          if (user.status !== 'ACTIVE') {
            throw new Error('Account is inactive. Please contact an administrator.')
          }

          // Customers are rental clients managed by staff. There is no customer portal,
          // so customer accounts can never sign in (same message as a wrong password,
          // so nobody can use this screen to find out who is a customer).
          if (user.role === 'CUSTOMER') {
            throw new Error('Invalid email or password')
          }

          const isPasswordValid = await bcrypt.compare(
            credentials.password,
            user.passwordHash
          )

          if (!isPasswordValid) {
            // An expired lock starts a fresh count
            const lockExpired = !!user.lockUntil && new Date(user.lockUntil) <= now
            const updated: any = await User.findOneAndUpdate(
              { _id: user._id },
              lockExpired
                ? { $set: { failedLoginAttempts: 1, lastFailedLoginAt: now }, $unset: { lockUntil: '' } }
                : { $inc: { failedLoginAttempts: 1 }, $set: { lastFailedLoginAt: now } },
              { new: true }
            ).select('+failedLoginAttempts').lean()
            ipThrottle.fail(ip)
            if (updated && (updated.failedLoginAttempts || 0) >= MAX_FAILED_ATTEMPTS) {
              await User.updateOne(
                { _id: user._id },
                { $set: { lockUntil: new Date(now.getTime() + LOCK_MINUTES * 60 * 1000) } }
              )
              logger.error(`Account locked after ${MAX_FAILED_ATTEMPTS} failed logins: ${email}`)
              throw new Error(LOCKED_MESSAGE)
            }
            throw new Error('Invalid email or password')
          }

          // Success: clear the failure counter (only writes when there is something to clear)
          if ((user.failedLoginAttempts || 0) > 0 || user.lockUntil) {
            await User.updateOne(
              { _id: user._id },
              { $set: { failedLoginAttempts: 0 }, $unset: { lockUntil: '' } }
            )
          }
          unknownEmailThrottle.clear(email)

          return {
            id: user._id.toString(),
            name: user.name,
            email: user.email,
            role: user.role as any,
            status: user.status,
          }
        } catch (error: any) {
          logger.error('Auth error:', error)
          throw new Error(error.message || 'Authentication failed')
        }
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger }) {
      if (user) {
        token.id = user.id
        token.role = user.role
        token.status = user.status
      }
      
      return token
    },
    async session({ session, token }) {
      if (session.user && token) {
        session.user.id = token.id as string
        session.user.role = token.role
        session.user.status = token.status as string
      }
      return session
    },
  },
  pages: {
    signIn: '/login',
  },
  session: {
    strategy: 'jwt',
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
  secret: process.env.NEXTAUTH_SECRET,
}

