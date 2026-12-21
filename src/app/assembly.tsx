'use client';

import { useEffect, useRef } from 'react';

export function Assembly() {
    const ref = useRef<HTMLVideoElement>(null);
    useEffect(() => {
        const video = ref.current!;
        const controller = new AbortController();
        const { signal } = controller;

        function scrub() {
            if (!Number.isFinite(video.duration)) return;
            const { top, height } = video.getBoundingClientRect();
            const distance = top + window.scrollY + height * 0.4;
            const progress = Math.max(0, Math.min(1, window.scrollY / distance));
            const time = video.duration * progress;
            if (Math.abs(video.currentTime - time) > 0.01) video.currentTime = time;
        }

        video.addEventListener('loadedmetadata', scrub, { signal });
        window.addEventListener('scroll', scrub, { passive: true, signal });
        window.addEventListener('resize', scrub, { signal });
        scrub();
        return () => controller.abort();
    }, []);

    return (
        <video ref={ref} aria-hidden="true" poster="/assembly.webp" muted playsInline disablePictureInPicture>
            <source src="/assembly.mp4" type="video/mp4" media="(prefers-reduced-motion: no-preference)" />
        </video>
    );
}
