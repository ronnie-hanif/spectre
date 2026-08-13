// EXPECT: spectre.plaintext-password-compare
interface User {
  email: string;
  password: string;
}

export function login(user: User, password: string) {
  if (user.password === password) {
    return true;
  }
  return user.password == password;
}
