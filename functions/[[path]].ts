// 모든 화면 주소의 초기 HTML(제목·설명·canonical·구조화 데이터·본문 요약). 정적 파일은 public/_routes.json에서 제외합니다.
import { handleSeoRequest, type SeoContext } from '../server/seo';

export const onRequest = (ctx: SeoContext) => handleSeoRequest(ctx);
