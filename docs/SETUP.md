# 외부 서비스 설정 가이드 (대시보드 기준)

지도는 MapLibre GL JS와 OpenStreetMap 기본 타일을 사용합니다. 지도 표시에 API 키는 필요하지 않습니다. 자체 스타일을 사용하려면 빌드 환경 변수 `VITE_MAP_STYLE_URL`에 MapLibre 스타일 JSON 주소를 지정합니다.
모든 단계는 각 서비스의 웹 대시보드에서 진행할 수 있습니다. 메뉴 이름은 서비스 개편에 따라 조금 다를 수 있습니다.

> 프런트엔드에 넣는 값은 아래 세 개뿐입니다. **Supabase service_role(secret) 키는 절대 넣지 않습니다.**
>
> | 변수 | 값 |
> |---|---|
> | `VITE_SUPABASE_URL` | Supabase Project URL |
> | `VITE_SUPABASE_ANON_KEY` | Supabase anon(또는 publishable) 키 |
> | `VITE_KAKAO_JS_KEY` | Kakao JavaScript 키 |
> | `VITE_ENABLE_LOCAL_MODE` | 운영 배포에서는 `false` 권장(로컬 체험 모드 비활성화) |

---

## 1. Supabase

### 1-1. 프로젝트 만들기
1. https://supabase.com/dashboard 에서 **New project**를 만듭니다. 지역은 사용자와 가까운 곳(예: Northeast Asia (Seoul))을 고릅니다.
2. 데이터베이스 비밀번호는 안전한 곳에 보관합니다(앱에는 필요하지 않습니다).

### 1-2. 스키마 적용
1. 왼쪽 메뉴 **SQL Editor** → **New query**.
2. 저장소의 `supabase/migrations/20261208000000_init.sql` 전체 내용을 붙여넣고 **Run**.
3. **Table Editor**에서 `saunas`, `user_places`, `visits` 등의 테이블이 생기고 각 테이블에 RLS가 켜져 있는지(“RLS enabled”) 확인합니다.

Supabase CLI를 쓰는 경우 `supabase link` 후 `supabase db push`로도 같은 마이그레이션을 적용할 수 있습니다.

### 1-3. 인증 설정
1. **Authentication → Sign In / Providers → Email**: 활성화. “Confirm email”은 운영에서는 켜 두는 것을 권장합니다(켜면 가입 후 메일 확인 화면이 표시됩니다).
2. **Authentication → URL Configuration**
   - **Site URL**: 배포 주소(예: `https://sauna-atlas.pages.dev` 또는 사용자 도메인)
   - **Redirect URLs**: `https://<배포 도메인>/auth/login`, 개발용 `http://localhost:5173/auth/login`
3. (선택) **Authentication → Emails**에서 확인 메일 문구를 한국어로 바꿀 수 있습니다.

### 1-4. 키 확인
**Project Settings → API**(또는 **API Keys**)에서
- **Project URL** → `VITE_SUPABASE_URL`
- **anon public**(또는 **publishable**) 키 → `VITE_SUPABASE_ANON_KEY`

`service_role`/`secret` 키는 복사하지 않습니다. 이 앱은 그 키 없이 동작하도록 만들었습니다.

### 1-5. 관리자 지정
관리자는 화면에서 스스로 지정할 수 없습니다(프로필 값으로 판단하지 않음).
1. 관리자가 될 계정으로 먼저 가입합니다.
2. **Authentication → Users**에서 해당 사용자의 UUID를 복사합니다.
3. **SQL Editor**에서 실행합니다.
   ```sql
   insert into public.app_admins (user_id) values ('<사용자 UUID>');
   ```
4. 다시 로그인하면 사이드바/MY 메뉴에 “신고 관리”가 나타납니다(`/admin/reports`).

해제는 `delete from public.app_admins where user_id = '<UUID>';` 입니다.

### 1-6. 최초 운영자 기록 가져오기
운영자 계정으로 로그인 → **MY → 데이터 가져오기**에서 `data/initial-import/operator-visits.txt` 내용을 붙여넣고, 미리보기 수치(장소 20 · 방문 47 · 방문 장소 19 · 예정 1)를 확인한 뒤 가져옵니다. 이후 각 장소의 “위치 확인”으로 실제 지점을 연결합니다.

---

## 2. Kakao Developers (선택 사항 · 장소 검색)

1. https://developers.kakao.com → **내 애플리케이션 → 애플리케이션 추가하기**.
2. **앱 설정 → 앱 키**에서 **JavaScript 키**를 복사 → `VITE_KAKAO_JS_KEY`.
   - REST API 키·Admin 키는 사용하지 않습니다. 장소 검색도 JavaScript SDK의 `services` 라이브러리로 처리합니다.
3. **앱 설정 → 플랫폼 → Web → 사이트 도메인 등록**에 아래를 모두 넣습니다.
   - `http://localhost:5173` (개발)
   - `https://<프로젝트>.pages.dev` (Cloudflare 기본 도메인)
   - 사용자 도메인이 있다면 그 주소
   등록되지 않은 도메인에서는 SDK가 거부되어 앱이 목록 모드로 대체됩니다.
4. 콘솔에 “카카오맵” 제품 사용 설정 항목이 보이면 **사용(ON)**으로 바꿉니다. 정책상 지도 API 사용을 별도로 활성화해야 하는 경우가 있습니다.
5. 이용 조건: 지도 화면에서 Kakao 로고와 저작권 표기를 가리지 않아야 하고, 장소 검색 결과를 대량으로 저장해 별도 데이터베이스로 쓰지 않아야 합니다. 이 앱은 사용자가 직접 고른 장소 1건의 이름·주소·좌표·장소 ID만 저장합니다. 최신 약관은 Kakao Developers 문서에서 확인해 주세요.

---

## 3. Cloudflare Pages (배포)

1. https://dash.cloudflare.com → **Workers & Pages → Create → Pages → Connect to Git**.
2. 이 저장소와 배포할 브랜치를 선택합니다.
3. 빌드 설정
   | 항목 | 값 |
   |---|---|
   | Framework preset | None (또는 Vite) |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
4. **Environment variables (Production / Preview)**
   | 이름 | 값 |
   |---|---|
   | `NODE_VERSION` | `22` (Vite 8은 Node 20.19 이상 필요) |
   | `VITE_SUPABASE_URL` | 1-4의 Project URL |
   | `VITE_SUPABASE_ANON_KEY` | 1-4의 anon/publishable 키 |
   | `VITE_KAKAO_JS_KEY` | 2의 JavaScript 키 |
   | `VITE_ENABLE_LOCAL_MODE` | `false` |
   `VITE_` 값은 빌드 시점에 번들에 들어가므로, 값을 바꾼 뒤에는 **다시 배포**해야 합니다.
5. **Save and Deploy**. 배포 후 주소를 Supabase Site URL/Redirect URLs(1-3)와 Kakao 사이트 도메인(2-3)에 추가합니다.
6. SPA 라우팅은 `public/_redirects`(`/* /index.html 200`), 캐시·보안 헤더는 `public/_headers`가 처리합니다. 별도 설정은 필요 없습니다.

`wrangler`로 직접 올릴 때는 `npm run build` 후 `npx wrangler pages deploy dist --project-name sauna-atlas` 입니다(로컬 `.env.local`의 값으로 빌드됨).

---

## 4. 배포 후 확인 순서

1. 화면 상단에 “로컬 체험 모드” 띠가 **보이지 않는지** 확인합니다. 보이면 Supabase 변수가 빌드에 들어가지 않은 것입니다.
2. 회원가입 → (메일 확인) → 로그인.
3. 탐색 화면과 나의 지도에서 지도와 마커를 확인합니다. 목록으로 전환되면 브라우저의 WebGL 지원과 지도 타일·스타일의 네트워크 요청을 확인합니다.
4. 방문 기록 1건 추가 → 나의 지도·통계 반영 확인.
5. 두 번째 계정으로 로그인해 첫 계정의 방문 기록이 보이지 않는지 확인합니다.
