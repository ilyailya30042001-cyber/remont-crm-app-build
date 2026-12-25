package ru.remont.crm;

import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView wv = getBridge().getWebView();
        // Крупный шрифт в настройках телефона раздувает подписи и панель вылезает за экран — вёрстка рассчитана сама
        wv.getSettings().setTextZoom(100);
        // Без «растягивания» страницы при прокрутке до края: иначе вместе с ней сдвигается нижняя панель
        wv.setOverScrollMode(View.OVER_SCROLL_NEVER);
    }
}
