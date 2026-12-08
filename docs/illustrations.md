# 외관 아카이브 운영 설정

1. 한탕주의보 Supabase 프로젝트의 SQL Editor에서 `supabase/migrations/20261208010000_illustrations.sql`을 한 번 실행합니다. 기존 초기화 SQL을 다시 실행하지 않습니다.
2. Cloudflare 대시보드에서 R2 Standard 버킷 `hantang-assets`를 선택하거나 생성합니다. 버킷은 비공개로 유지합니다.
3. Workers & Pages → sauna-alert → Settings → Bindings에서 R2 bucket 바인딩 이름을 `HANTANG_ASSETS`로 지정합니다. 운영은 운영 버킷, 프리뷰는 별도 테스트 버킷 및 테스트 DB에 연결합니다.
4. Functions 런타임에서 `SUPABASE_URL`, `SUPABASE_ANON_KEY` 또는 기존 `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`를 사용할 수 있게 설정하고 재배포합니다. 공개 publishable key를 사용할 수 있습니다.
5. 기존 관리자 계정으로 로그인하여 신고 관리 → 외관 아카이브 관리에서 목욕탕을 선택합니다. PNG 또는 WebP를 올리고 권리를 확인한 뒤 저장합니다. 운영 전 등록, 비로그인 조회, 교체, 삭제를 순서대로 확인합니다.

이미지 교체는 새 객체를 먼저 저장한 뒤 기존 리비전을 확인하여 DB를 갱신합니다. 충돌 시 새 객체를 정리합니다. 통신이 중단되어 저장 결과가 불분명하거나 장소 자체가 삭제된 경우 R2의 sauna-illustrations 경로와 DB의 sauna_id, version을 대조합니다. 현재 경로는 sauna-illustrations/{sauna_id}/cover-{version}.webp입니다. 24시간 이상 경과한 미참조 객체만 DB를 다시 확인하고 정리합니다. 관리자 메모는 공개 조회 함수에 포함되지 않습니다.
