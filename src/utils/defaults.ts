import type { EventSettings } from '../types/luckyDraw';

export const DEFAULT_SETTINGS: EventSettings = {
  registrationClosed: false,
  allowDuplicateWinners: false,
  retentionPeriodText: '행사 종료 및 경품 수령 확인 완료 후 30일 이내 파기',
  consentPurposeText: '2026 정보보호 페스타 행운권 추첨 진행 및 경품 지급 대상자 확인',
  consentItemsText: '소속 부서, 성명',
  consentRefusalNotice:
    '개인정보 수집·이용에 동의하지 않으실 수 있으나, 미동의 시 행운권 추첨 참여가 제한됩니다.',
};
