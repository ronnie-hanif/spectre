// This file is clean — should produce ZERO findings (false-positive check)
import bcrypt from 'bcrypt'
import jwt from 'jsonwebtoken'

async function getUser(id: string) {
  return db.query('SELECT * FROM users WHERE id = $1', [id])
}

const apiKey = process.env.API_KEY

async function login(user: any, password: string) {
  return bcrypt.compare(password, user.hash)
}

function makeToken(payload: any) {
  return jwt.sign(payload, process.env.SECRET, { expiresIn: '15m' })
}
