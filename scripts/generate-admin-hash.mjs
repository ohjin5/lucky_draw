#!/usr/bin/env node
import bcrypt from 'bcryptjs';

const MIN_LENGTH = 6;
const MAX_LENGTH = 100;
const BCRYPT_COST = 12;

function readHiddenPassword(promptText) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;

    if (!stdin.isTTY) {
      let data = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (chunk) => {
        data += chunk;
      });
      stdin.on('end', () => {
        resolve(data.replace(/\r?\n$/, ''));
      });
      stdin.on('error', reject);
      return;
    }

    stdout.write(promptText);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';

    const cleanup = () => {
      stdin.removeListener('data', onData);
      try {
        stdin.setRawMode(Boolean(wasRaw));
      } catch {
        // ignore if stream closed
      }
      stdin.pause();
    };

    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          // Ctrl+C
          cleanup();
          stdout.write('\n취소되었습니다.\n');
          process.exit(130);
        } else if (ch === '\r' || ch === '\n') {
          cleanup();
          stdout.write('\n');
          resolve(value);
          return;
        } else if (ch === '\u007f' || ch === '\b') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write('\b \b');
          }
        } else if (ch >= ' ') {
          value += ch;
          stdout.write('*');
        }
      }
    };

    stdin.on('data', onData);
  });
}

async function main() {
  console.log('=== 2026 정보보호 페스타 관리자 비밀번호 해시 생성기 (bcrypt) ===');
  console.log('입력하신 비밀번호는 화면이나 터미널 명령어 기록에 남지 않습니다.\n');

  const password = await readHiddenPassword('새 관리자 비밀번호 입력 (6~100자, 10자 이상 권장): ');
  if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
    console.error(`\n오류: 비밀번호는 ${MIN_LENGTH}자 이상 ${MAX_LENGTH}자 이하로 입력해 주세요.`);
    process.exit(1);
  }

  if (process.stdin.isTTY) {
    const confirm = await readHiddenPassword('비밀번호 다시 입력 (확인): ');
    if (password !== confirm) {
      console.error('\n오류: 두 비밀번호가 일치하지 않습니다. 다시 시도해 주세요.');
      process.exit(1);
    }
  }

  const hash = await bcrypt.hash(password, BCRYPT_COST);

  console.log('\n생성 완료! 아래 값만 복사하여 AI Studio Secrets 및 Vercel Environment Variables에 등록하세요:');
  console.log('----------------------------------------------------------------');
  console.log(`ADMIN_PASSWORD_HASH=${hash}`);
  console.log('----------------------------------------------------------------');
  console.log('※ AI Studio Secrets / Vercel 입력 시 앞뒤 따옴표 없이 $2b$12$... 값 전체를 그대로 붙여넣으세요.');
}

main().catch((err) => {
  console.error('해시 생성 중 오류가 발생했습니다:', err?.message || err);
  process.exit(1);
});
