import bcrypt from 'bcryptjs';

export const ADMIN_PASSWORD_MIN_LENGTH = 6;
export const ADMIN_PASSWORD_MAX_LENGTH = 100;
export const ADMIN_BCRYPT_COST = 12;
export const BCRYPT_HASH_PATTERN = /^\$2[aby]\$(0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/;

export interface PasswordValidationResult {
  valid: boolean;
  error?: string;
}

export function validateNewAdminPassword(
  password: string,
  confirmPassword: string
): PasswordValidationResult {
  if (!password) {
    return { valid: false, error: '새 관리자 비밀번호를 입력해 주세요.' };
  }
  if (password.length < ADMIN_PASSWORD_MIN_LENGTH || password.length > ADMIN_PASSWORD_MAX_LENGTH) {
    return {
      valid: false,
      error: `비밀번호는 ${ADMIN_PASSWORD_MIN_LENGTH}자 이상 ${ADMIN_PASSWORD_MAX_LENGTH}자 이하로 입력해 주세요.`,
    };
  }
  if (password !== confirmPassword) {
    return { valid: false, error: '비밀번호 확인이 일치하지 않습니다.' };
  }
  return { valid: true };
}

export async function generateBcrypt12Hash(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(ADMIN_BCRYPT_COST);
  return bcrypt.hash(password, salt);
}

export async function verifyBcryptHashMatch(password: string, hash: string): Promise<boolean> {
  if (!BCRYPT_HASH_PATTERN.test(hash)) return false;
  return bcrypt.compare(password, hash);
}
