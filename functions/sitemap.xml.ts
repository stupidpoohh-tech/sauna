// /sitemap.xml — 공개 장소·색인 기준을 넘는 지역/시설 페이지. 장소를 추가·수정하면 다음 요청부터 반영됩니다(최대 15분 캐시).
import { handleSitemap, type SeoContext } from '../server/seo';

export const onRequest = (ctx: SeoContext) => handleSitemap(ctx);
