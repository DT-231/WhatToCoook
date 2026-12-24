-- T34: Link video YouTube/TikTok trong bài (tối đa 1 video mỗi bài, không nhận mã nhúng tùy ý).
ALTER TABLE post
    ADD COLUMN video_provider   VARCHAR(16)  NULL,
    ADD COLUMN video_id         VARCHAR(32)  NULL,
    ADD COLUMN video_source_url VARCHAR(512) NULL,
    ADD CONSTRAINT ck_post_video_consistent CHECK (
        (video_provider IS NULL AND video_id IS NULL AND video_source_url IS NULL)
        OR (
            video_provider IS NOT NULL
            AND video_source_url IS NOT NULL
            AND char_length(video_source_url) <= 500
            AND video_source_url ~ '\A[\x21-\x5B\x5D-\x7E]+\Z'
            AND (
                (
                    video_provider = 'youtube'
                    AND video_id IS NOT NULL
                    AND video_id ~ '\A[A-Za-z0-9_-]{11}\Z'
                    AND video_source_url = ('https://www.youtube.com/watch?v=' || video_id)
                )
                OR (
                    video_provider = 'tiktok'
                    AND (
                        (
                            video_id IS NOT NULL
                            AND video_id ~ '\A[0-9]{1,25}\Z'
                            AND video_source_url ~ '\Ahttps://www\.tiktok\.com/@[A-Za-z0-9_.]{1,64}/video/[0-9]{1,25}\Z'
                            AND video_source_url NOT LIKE '%..%'
                            AND video_source_url LIKE ('https://www.tiktok.com/@%/video/' || video_id)
                        )
                        OR (
                            video_id IS NULL
                            AND video_source_url ~ '\Ahttps://vm\.tiktok\.com/[A-Za-z0-9_-]{4,32}\Z'
                        )
                    )
                )
            )
        )
    );
