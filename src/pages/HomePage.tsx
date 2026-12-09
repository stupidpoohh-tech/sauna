/**
 * 홈 = 발견. 전국 목욕탕 지도·검색·필터·목록(기존 전국한탕)을 홈에서 바로 씁니다.
 * 개인 기록(목욕권·최근 한탕 등)은 MY로 옮겼습니다.
 */
import '@/home.css';
import { House } from 'lucide-react';
import { HomeHeader } from '@/components/layout/AppShell';
import { BathhouseExplorer, GlobalSearch } from '@/components/home/BathhouseExplorer';

export function HomePage() {
  return (
    <div className="ticket-home">
      <HomeHeader />
      <section className="home-hero" aria-label="한탕주의보 소개">
        <div className="home-hero-copy">
          <p>대한민국 목욕탕 아카이브</p>
          <h1>
            오늘도 <em>한탕</em>
            <br />
            하시죠!
          </h1>
          <p>
            건전한 한탕주의를
            <br className="home-mobile-break" /> 지향합니다.
          </p>
        </div>
      </section>
      <GlobalSearch />
      <BathhouseExplorer />
      <footer className="creator-footer">
        <a href="https://dada-town.com/" target="_blank" rel="noopener noreferrer">
          <span>만든 사람 DADA</span>
          <span className="creator-home-icon"><House size={16} aria-hidden="true" /></span>
        </a>
      </footer>
    </div>
  );
}
