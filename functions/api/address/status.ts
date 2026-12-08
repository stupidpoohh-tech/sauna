// /api/address/status — 키는 서버 환경 변수(JUSO_SEARCH_KEY, JUSO_COORD_KEY)에서만 읽습니다.
import { pagesHandler } from '../../../server/pages';

export const onRequest = pagesHandler('status');
