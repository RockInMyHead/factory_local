package ru.openfactory.terminal;

import android.app.*;
import android.os.Bundle;
import android.os.Handler;
import android.net.ConnectivityManager;
import android.net.Network;
import android.database.Cursor;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.view.*;
import android.view.inputmethod.*;
import android.text.InputType;
import android.widget.*;
import java.io.*;
import java.net.URL;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

public class Terminal extends Activity {
    static final int INK=0xff203e67, BLUE=0xff246ebe, SOFT=0xffe0edff, WHITE=Color.WHITE,
        MUTED=0xff526d8d, RED=0xffad3636, GREEN=0xff157653;
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    String token="", company="";
    boolean busy,editable,home,sending,offline,historyOpen,leaving;
    String api="", displayed="";
    Journal journal;
    TextView connection;
    final Handler handler=new Handler();
    int retry=1000;
    final Runnable pump=()->sync();
    final ConnectivityManager.NetworkCallback networks=new ConnectivityManager.NetworkCallback(){
        @Override public void onAvailable(Network n){handler.post(()->schedule(100));}
        @Override public void onLost(Network n){
            handler.post(()->{if(journal!=null){offline=true;updateBadge();}});
        }
    };
    LinearLayout root,body;
    ScrollView scroll;
    TextView status;
    EditText scan;
    int dp(int size){return Math.round(size*getResources().getDisplayMetrics().density);}
    GradientDrawable bg(int color,int radius){
        GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));return d;
    }
    <T extends View> T add(LinearLayout parent,T view,int top){
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);
        lp.topMargin=dp(top);
        if(parent.getOrientation()==LinearLayout.HORIZONTAL){
            lp.width=0;lp.weight=1;
            if(parent.getChildCount()>0)lp.leftMargin=dp(8);
        }
        parent.addView(view,lp);return view;
    }
    LinearLayout panel(LinearLayout parent,boolean row){
        LinearLayout l=new LinearLayout(this);
        l.setOrientation(row?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        if(!row){l.setPadding(dp(16),dp(12),dp(16),dp(16));l.setBackground(bg(WHITE,16));}
        return add(parent,l,10);
    }
    TextView label(LinearLayout p,String s,int size,int color){
        TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);
        if(size>=16)t.setTypeface(Typeface.DEFAULT_BOLD);
        return add(p,t,4);
    }
    Button button(LinearLayout p,String text,int color,Runnable action){
        Button b=new Button(this);b.setAllCaps(false);b.setText(text);b.setTextSize(16);
        b.setPadding(dp(8),dp(10),dp(8),dp(10));b.setMinHeight(dp(52));
        b.setTextColor(color==SOFT?INK:WHITE);b.setBackground(bg(color,12));
        b.setOnClickListener(v->{if(!busy)action.run();});
        return add(p,b,8);
    }
    EditText field(LinearLayout p,String hint,boolean password){
        EditText e=new EditText(this);e.setHint(hint);e.setSingleLine(true);
        e.setTextColor(INK);e.setHintTextColor(MUTED);e.setTextSize(17);e.setMinHeight(dp(54));
        e.setInputType(InputType.TYPE_CLASS_TEXT|(password?InputType.TYPE_TEXT_VARIATION_PASSWORD:InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS));
        e.setPadding(dp(12),0,dp(10),0);
        GradientDrawable d=bg(0xfff5f9ff,10);d.setStroke(dp(1),0xffb5cce6);e.setBackground(d);
        return add(p,e,10);
    }
    void submit(EditText e,Runnable run){
        e.setImeOptions(EditorInfo.IME_ACTION_GO);
        e.setOnEditorActionListener((v,id,event)->{
            if(event!=null && event.getKeyCode()!=KeyEvent.KEYCODE_ENTER)return false;
            if(!busy && (event==null || event.getAction()==KeyEvent.ACTION_DOWN && event.getRepeatCount()==0))run.run();
            return true;
        });
    }
    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        getWindow().setStatusBarColor(INK);getWindow().setNavigationBarColor(INK);
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(0xffedf4fc);
        setContentView(root);
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(networks);
        api=getPreferences(0).getString("server","");
        if(api.isEmpty())setup();else login();
    }
    void shell(){
        root.removeAllViews();scan=null;home=false;historyOpen=false;displayed="";connection=null;
        LinearLayout header=new LinearLayout(this);header.setGravity(Gravity.CENTER_VERTICAL);
        header.setBackgroundColor(WHITE);header.setPadding(dp(16),dp(10),dp(16),dp(10));
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.logo);header.addView(logo,dp(34),dp(34));
        TextView brand=label(header,"Умный склад",17,INK);brand.setSingleLine(true);
        TextView side=new TextView(this);side.setText(token.isEmpty()?"ТСД":"Выйти");side.setTextColor(BLUE);
        side.setMinHeight(dp(40));side.setGravity(Gravity.CENTER);side.setMinWidth(dp(54));
        if(!token.isEmpty())side.setOnClickListener(v->{if(!busy)confirm("Завершить смену?",company,"Выйти",this::leave);});
        header.addView(side);root.addView(header,-1,-2);
        if(journal!=null){
            connection=new TextView(this);connection.setPadding(dp(16),dp(10),dp(16),dp(10));
            connection.setTextSize(14);connection.setOnClickListener(v->{if(!busy){if(historyOpen)main();else history();}});
            root.addView(connection,-1,-2);updateBadge();
        }
        scroll=new ScrollView(this);root.addView(scroll,-1,-1);
        body=new LinearLayout(this);body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(dp(14),dp(6),dp(14),dp(24));scroll.addView(body);
    }
    void statusLine(){status=label(body,"",14,MUTED);status.setVisibility(View.GONE);}
    void notice(String s,int color){
        status.setText(s);status.setTextColor(color);status.setVisibility(s.isEmpty()?View.GONE:View.VISIBLE);
        scroll.post(()->scroll.scrollTo(0,0));
    }
    void setup(){
        shell();label(body,"Подключение ТСД",26,INK);
        label(body,"На компьютере откройте «Ещё → Подключение ТСД».",16,MUTED);
        statusLine();
        LinearLayout form=panel(body,false);
        label(form,"Адрес сервера",17,INK);
        EditText address=field(form,"Сканируйте QR или введите IP",false);
        address.setText(api.replace("https://","").replace("/",""));
        address.requestFocus();address.selectAll();
        Runnable connect=()->{
            String host=address.getText().toString().trim().replaceFirst("^https://","").replaceFirst("/$","");
            if(!host.contains(":"))host+=":3443";
            String ip=host.substring(0,host.indexOf(':'));
            if(!host.equals(ip+":3443") || !android.util.Patterns.IP_ADDRESS.matcher(ip).matches() ||
              !(ip.startsWith("192.168.")||ip.startsWith("10.")||ip.matches("172[.](1[6-9]|2[0-9]|3[01])[.].*")||ip.equals("127.0.0.1"))){
                notice("Введите адрес со страницы ТСД",RED);return;
            }
            String target="https://"+host+"/";
            api=target;
            request("ping",new JSONObject(),r->{
                if(r.optInt("terminal")!=2){notice("Обновите сервер склада",RED);return;}
                getPreferences(0).edit().putString("server",target).apply();
                login();notice("Склад подключён",GREEN);
            });
        };
        button(form,"Подключиться",BLUE,connect);submit(address,connect);
        label(body,"Терминал и компьютер должны быть в одной сети склада.",14,MUTED);
    }
    void login(){
        handler.removeCallbacks(pump);sending=false;leaving=false;offline=false;retry=1000;
        if(journal!=null){journal.close();journal=null;}
        token="";company="";editable=false;shell();
        label(body,"Вход на склад",27,INK);
        label(body,"Войдите под отдельным логином сотрудника",14,MUTED);
        statusLine();
        LinearLayout form=panel(body,false);
        EditText user=field(form,"Логин",false),pass=field(form,"Пароль",true);
        user.setImeOptions(EditorInfo.IME_ACTION_NEXT);
        Runnable enter=()->{
            if(user.length()==0 || pass.length()==0){notice("Заполните оба поля",RED);return;}
            request("login",json("login",user.getText().toString().trim(),"password",pass.getText().toString()),r->{
                token=r.optString("token");company=r.optString("company","Склад");editable=r.optBoolean("editable");
                pass.setText("");
                journal=new Journal(this,r.optString("owner"));record("login","");main();
            });
        };
        button(form,"Войти",BLUE,enter);submit(pass,enter);
        button(body,api.replace("https://","").replace("/","")+"   ·   Изменить",SOFT,this::setup);
    }
    void main(){
        shell();home=true;
        label(body,company,14,MUTED);
        LinearLayout reader=panel(body,false);
        label(reader,"Сканирование",23,INK);
        scan=field(reader,"QR, код или название",false);
        scan.setShowSoftInputOnFocus(false);
        scan.setOnClickListener(v->{scan.setShowSoftInputOnFocus(true);keyboard().showSoftInput(scan,0);});
        submit(scan,this::lookup);
        LinearLayout row=panel(reader,true);
        button(row,"Открыть",BLUE,this::lookup);
        button(row,"Поиск",SOFT,()->search(scan.getText().toString().trim()));
        statusLine();focusScan();
        LinearLayout menu=panel(body,false);
        label(menu,"Склад",19,INK);
        button(menu,"Все объекты",SOFT,()->search(""));
        label(menu,"Сканер должен передавать код и Enter. Для ручного ввода коснитесь поля.",14,MUTED);
    }
    InputMethodManager keyboard(){return (InputMethodManager)getSystemService(INPUT_METHOD_SERVICE);}
    void focusScan(){
        if(scan!=null){scan.setShowSoftInputOnFocus(false);scan.requestFocus();scan.selectAll();}
    }
    void lookup(){
        String value=scan.getText().toString().trim();
        if(value.isEmpty()){notice("Отсканируйте код",RED);return;}
        openCard(value,"scan");
    }
    String type(String t){
        switch(t){
            case "box":return "Коробка"; case "shelf":return "Стеллаж";case "pallet":return "Палета";
            case "zone":return "Зона";case "item":return "Товар";default:return "Объект";
        }
    }
    void search(String q){
        if(!record(q.isEmpty()?"catalog":"search",q))return;
        read("catalog",json("query",q),"query:"+q,r->{
            JSONArray rows=r.optJSONArray("results");
            shell();button(body,"‹  К сканеру",SOFT,this::main);statusLine();
            label(body,q.isEmpty()?"Объекты склада":q,22,INK);
            label(body,"Найдено · "+r.optInt("count")+(r.optInt("count")>60?"   Показаны первые 60":" "),14,MUTED);
            list(body,rows);
            if(offline)notice("Сохранённые результаты поиска",MUTED);
        });
    }
    void list(LinearLayout parent,JSONArray rows){
        if(rows==null)return;
        for(int i=0;i<rows.length();i++){
            JSONObject obj=rows.optJSONObject(i);String id=obj.optString("id");
            String caption=type(obj.optString("type",obj.optString("objectType")))+"  ·  "+obj.optString("name",id);
            if(!obj.isNull("quantity"))caption+="  × "+obj.optString("quantity");
            button(parent,caption,SOFT,()->card(id));
        }
    }
    void card(String code){
        openCard(code,"card");
    }
    void openCard(String code,String kind){
        if(!record(kind,code))return;
        read("card",json("code",code),"lookup:"+code,r->showCard(r,offline?"Сохранённая карточка":""));
    }
    void showCard(JSONObject data,String message){
        main();home=false;body.removeViewAt(body.getChildCount()-1);
        notice(message,GREEN);
        JSONObject item=data.optJSONObject("item");
        if(item==null){main();notice(message,GREEN);return;}
        String kind=data.optString("type"),id=item.optString("id"),name=item.optString("name",id);
        displayed=id;
        LinearLayout tile=panel(body,false);
        label(tile,type(kind)+"  ·  "+id,13,BLUE);
        label(tile,name,22,INK);
        label(tile,item.optString("location",""),16,MUTED);
        if("item".equals(kind)){
            int n=item.optInt("quantity");
            JSONObject last=journal.lastChange(id);
            int shown=last==null?n:Journal.projected(last);
            label(tile,last==null?"Остаток  ·  "+item.optString("quantity"):"После отправки  ·  "+shown,20,INK);
            if(editable && item.optDouble("quantity")==n){
                LinearLayout actions=panel(tile,true);
                button(actions,"+ Приход",BLUE,()->change(id,name,shown,1));
                if(shown>0)button(actions,"− Расход",RED,()->change(id,name,shown,-1));
            }
        } else {
            JSONArray items=item.optJSONArray("contents");
            label(tile,"Содержимое  ·  "+(items==null?0:items.length()),14,MUTED);
            list(tile,items);
        }
        button(body,"Следующий код",BLUE,this::main);
    }
    void confirm(String title,String msg,String yes,Runnable go){
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(title).setMessage(msg)
            .setNegativeButton("Отмена",(d,w)->{if(journal!=null)record("cancel",title);}).setPositiveButton(yes,(d,w)->go.run()).create();
        dialog.setOnCancelListener(d->{if(journal!=null)record("cancel",title);});
        dialog.setOnKeyListener((d,key,e)->key==KeyEvent.KEYCODE_ENTER || key==KeyEvent.KEYCODE_NUMPAD_ENTER);
        dialog.show();
    }
    void change(String id,String name,int n,int delta){
        String warning=delta<0 && n==1?"\nПоследняя единица. Карточка может быть удалена.":"";
        confirm(delta>0?"Приход +1":"Расход −1",name+"\nОстаток   "+n+" → "+(n+delta)+warning,"Подтвердить",()->
            {
                if(journal==null || !id.equals(displayed))return;
                try{journal.append(delta>0?"add_one":"remove_one",id,n);}
                catch(android.database.SQLException e){notice("Нет места для записи операции",RED);return;}
                JSONObject card=journal.cached("item:"+id);
                if(card!=null)showCard(card,"В очереди · "+name);else main();
                schedule(0);
            });
    }
    JSONObject json(Object... pairs){
        JSONObject r=new JSONObject();
        try{for(int i=0;i<pairs.length;i+=2)r.put((String)pairs[i],pairs[i+1]);}
        catch(JSONException ex){throw new IllegalArgumentException(ex);}
        return r;
    }
    boolean record(String kind,String value){
        if(value.length()>1024 || value.indexOf(0)>=0){notice("Слишком длинный код",RED);return false;}
        try{journal.append(kind,value,-1);}
        catch(android.database.SQLException e){notice("Не удалось сохранить действие",RED);return false;}
        updateBadge();if(!offline)schedule(200);return true;
    }
    void leave(){
        if(!record("logout",""))return;
        leaving=true;busy=true;
        if(offline){login();notice("Очередь сохранена до следующего входа",MUTED);}
        else schedule(0);
    }
    void updateBadge(){
        if(connection==null||journal==null)return;
        int pending=journal.count("pending"),errors=journal.count("conflict")+journal.count("rejected");
        connection.setBackgroundColor(errors>0||offline?0xfffff0db:0xffddf3ef);
        connection.setTextColor(errors>0||offline?0xff90440d:GREEN);
        connection.setText((offline?"Нет связи":sending?"Отправка":"На связи")+"  ·  "+
            (errors>0?"Проверить: "+errors+"  ·  ":"")+(pending>0?"В очереди: "+pending:"Журнал")+"  ›");
    }
    String title(String kind){
        switch(kind){
            case "scan":return "Сканирование";case "search":return "Поиск";
            case "login":return "Вход";case "logout":return "Выход";
            case "catalog":return "Каталог";case "add_one":return "Приход +1";
            case "remove_one":return "Расход −1";default:return "Карточка";
        }
    }
    void history(){
        shell();historyOpen=true;
        button(body,"‹ К сканеру",SOFT,this::main);statusLine();
        label(body,"Журнал терминала",22,INK);
        button(body,"Отправить сейчас",BLUE,()->schedule(0));
        SimpleDateFormat format=new SimpleDateFormat("dd.MM HH:mm",Locale.getDefault());
        try(Cursor rows=journal.history()){
            while(rows.moveToNext()){
                JSONObject p=Journal.parse(rows.getString(0));
                String state=rows.getString(1),note=rows.getString(2),id=rows.getString(3);
                LinearLayout entry=panel(body,false);
                label(entry,title(p.optString("kind"))+"  "+p.optString("code"),16,INK);
                label(entry,format.format(new Date(p.optLong("at")))+"   "+
                    (state.equals("ok")?"Доставлено":state.equals("pending")?"В очереди":"Не проведено"),14,state.equals("ok")?GREEN:MUTED);
                if(!note.isEmpty())label(entry,note,14,RED);
                if(state.equals("conflict")||state.equals("rejected"))
                    button(entry,"Понятно · проверить заново",SOFT,()->{
                        journal.reviewed(id);main();card(p.optString("code"));
                    });
            }
        }
    }
    void schedule(int delay){
        handler.removeCallbacks(pump);
        if(journal!=null&&!sending)handler.postDelayed(pump,delay);
    }
    void sync(){
        if(sending||journal==null)return;
        JSONArray packets=journal.batch();
        if(packets.length()==0 && leaving){
            busy=false;request("logout",new JSONObject(),r->login());return;
        }
        sending=true;updateBadge();
        Journal scope=journal;
        send("sync",json("owner",scope.owner,"packets",packets),(code,r)->{
            if(scope!=journal)return;
            sending=false;
            if(code==401||code==403){
                busy=false;login();notice("Войдите снова. Очередь сохранена.",RED);return;
            }
            if(code==200){
                try{
                    journal.acknowledge(packets,r.optJSONArray("acks"));
                    offline=false;retry=1000;
                    if(historyOpen&&packets.length()>0)history();
                    for(int i=0;i<packets.length();i++){
                        JSONObject p=packets.optJSONObject(i);
                        if(!busy && p.has("expected") && displayed.equals(p.optString("code"))){
                            JSONObject ack=r.optJSONArray("acks").optJSONObject(i);
                            JSONObject card=journal.cached("item:"+displayed);
                            if(!"ok".equals(ack.optString("status"))){
                                main();notice("Не проведено. "+ack.optString("error"),RED);
                            }else if(journal.lastChange(displayed)==null){
                                if(card!=null)showCard(card,"Сохранено на складе");
                                else{main();notice("Операция проведена",GREEN);}
                            }
                        }
                    }
                    updateBadge();schedule(leaving||journal.count("pending")>0?50:15000);return;
                }catch(JSONException|android.database.SQLException e){/* Keep packets for retry. */}
            }
            offline=true;updateBadge();
            if(leaving){busy=false;login();notice("Очередь сохранена до следующего входа",MUTED);return;}
            schedule(retry);retry=Math.min(30000,retry*2);
        });
    }
    interface Result{void accept(JSONObject data);}
    interface Reply{void accept(int status,JSONObject data);}
    void read(String path,JSONObject payload,String key,Result done){
        request(path,payload,r->{
            if(!offline){
                if(path.equals("card")){
                    JSONObject item=r.optJSONObject("item");
                    if(item==null){notice("Нет карточки",RED);return;}
                    String id=item.optString("id");
                    journal.remember("item:"+id,r);
                    journal.remember("lookup:"+id,json("ref",id));
                    journal.remember(key,json("ref",id));
                }else journal.remember(key,r);
            }
            done.accept(r);
        },key);
    }
    void request(String path,JSONObject payload,Result done){request(path,payload,done,null);}
    void request(String path,JSONObject payload,Result done,String key){
        if(busy)return;
        busy=true;
        keyboard().hideSoftInputFromWindow(root.getWindowToken(),0);
        notice("Связь со складом…",MUTED);
        Journal scope=journal;
        Reply reply=(code,data)->{
            if(scope!=journal)return;
            busy=false;
            if(code==200){offline=false;updateBadge();done.accept(data);return;}
            if(path.equals("logout")){login();return;}
            if(code==401 && !token.isEmpty()){login();notice("Войдите снова. Очередь сохранена.",RED);return;}
            if(code==0||code>=500){
                if(key!=null){
                    if(!offline)schedule(retry);offline=true;updateBadge();
                    JSONObject copy=journal.cached(key);
                    if(copy!=null && copy.has("ref"))copy=journal.cached("item:"+copy.optString("ref"));
                    if(copy!=null){done.accept(copy);return;}
                    main();notice("Нет связи. Данные ещё не сохранены на ТСД.",RED);return;
                }
                notice("Проверьте Wi-Fi и адрес на компьютере",RED);return;
            }
            if(scan!=null)main();
            notice(data.optString("error","Ошибка склада"),RED);focusScan();
        };
        if(offline && key!=null)reply.accept(0,new JSONObject());
        else send(path,payload,reply);
    }
    void send(String path,JSONObject payload,Reply reply){
        String auth=token,url=api+path;
        worker.execute(()->{
            HttpsURLConnection c=null;
            try{
                c=(HttpsURLConnection)new URL(url).openConnection();
                c.setConnectTimeout(3000);c.setReadTimeout(11000);c.setInstanceFollowRedirects(false);
                c.setRequestMethod("POST");c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");
                if(!auth.isEmpty())c.setRequestProperty("Authorization","Bearer "+auth);
                byte[] bytes=payload.toString().getBytes("UTF-8");c.setFixedLengthStreamingMode(bytes.length);
                try(OutputStream out=c.getOutputStream()){out.write(bytes);}
                int code=c.getResponseCode();
                StringBuilder buffer=new StringBuilder();
                try(Reader in=new InputStreamReader(code>=400?c.getErrorStream():c.getInputStream(),"UTF-8")){
                    char[] chunk=new char[4096];int n;
                    while((n=in.read(chunk))!=-1)buffer.append(chunk,0,n);
                }
                JSONObject data=new JSONObject(buffer.toString());
                runOnUiThread(()->{if(!isDestroyed())reply.accept(code,data);});
            } catch(Exception e){
                runOnUiThread(()->{if(!isDestroyed())reply.accept(0,new JSONObject());});
            } finally{if(c!=null)c.disconnect();}
        });
    }
    @Override public void onBackPressed(){
        if(busy)return;
        if(!token.isEmpty()&&!home)main();else if(journal!=null)moveTaskToBack(true);else super.onBackPressed();
    }
    @Override public void onDestroy(){
        handler.removeCallbacksAndMessages(null);
        getSystemService(ConnectivityManager.class).unregisterNetworkCallback(networks);
        if(journal!=null)journal.close();
        worker.shutdownNow();super.onDestroy();
    }
}
