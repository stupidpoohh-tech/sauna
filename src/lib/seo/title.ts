/**
 * 브라우저 탭 제목. 첫 접속의 제목·설명·canonical은 서버(Pages Functions)가 초기 HTML에 넣고,
 * 앱 안에서 화면을 옮길 때는 여기서 제목만 맞춥니다(검색엔진은 주소마다 서버 HTML을 다시 받습니다).
 */
import { useEffect, useLayoutEffect } from 'react';
import { DISCOVER_TITLE, HOME_TITLE, SITE_NAME } from './meta';

export function defaultTitle(pathname: string): string {
  if (pathname === '/') return HOME_TITLE;
  if (pathname.replace(/\/+$/, '') === '/discover') return DISCOVER_TITLE;
  return SITE_NAME;
}

/** 화면 이동마다 기본 제목으로 되돌립니다(레이아웃 효과라 각 화면의 useDocumentTitle보다 먼저 실행). */
export function useDefaultTitle(pathname: string) {
  useLayoutEffect(() => {
    document.title = defaultTitle(pathname);
  }, [pathname]);
}

/** 데이터가 준비되면 화면 고유 제목으로 바꿉니다. null이면 그대로 둡니다. */
export function useDocumentTitle(title: string | null | undefined) {
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
}
