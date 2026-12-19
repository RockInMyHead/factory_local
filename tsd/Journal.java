package ru.openfactory.terminal;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import java.util.UUID;
import org.json.*;

// All access is serialized on the activity thread. Rows survive lost replies and restarts.
final class Journal {
    private final SQLiteDatabase db;
    final String owner;
    Journal(Context context,String owner,String pin){
        this.owner=owner;
        db=context.openOrCreateDatabase(pin.isEmpty()?"terminal.db":"terminal-"+pin+".db",Context.MODE_PRIVATE,null);
        db.execSQL("CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT,id TEXT UNIQUE,kind TEXT,code TEXT,packet TEXT,state TEXT DEFAULT 'pending',note TEXT DEFAULT '')");
        db.execSQL("CREATE INDEX IF NOT EXISTS sender ON events(owner,state,seq)");
        db.execSQL("CREATE TABLE IF NOT EXISTS cache(owner TEXT,k TEXT,value TEXT,PRIMARY KEY(owner,k))");
    }
    static JSONObject parse(String s){
        try{return new JSONObject(s);}catch(JSONException ex){throw new IllegalStateException(ex);}
    }
    void remember(String key,JSONObject value){
        db.execSQL("INSERT OR REPLACE INTO cache VALUES(?,?,?)",new Object[]{owner,key,value.toString()});
    }
    JSONObject cached(String key){
        try(Cursor c=db.rawQuery("SELECT value FROM cache WHERE owner=? AND k=?",new String[]{owner,key})){
            return c.moveToFirst()?parse(c.getString(0)):null;
        }
    }
    int count(String state){
        try(Cursor c=db.rawQuery("SELECT count(*) FROM events WHERE owner=? AND state=?",new String[]{owner,state})){
            c.moveToFirst();return c.getInt(0);
        }
    }
    JSONObject lastChange(String code){
        try(Cursor c=db.rawQuery("SELECT packet FROM events WHERE owner=? AND state='pending' AND code=? AND kind IN ('add_one','remove_one') ORDER BY seq DESC LIMIT 1",new String[]{owner,code})){
            return c.moveToFirst()?parse(c.getString(0)):null;
        }
    }
    static int projected(JSONObject packet){
        return packet.optInt("expected")+("add_one".equals(packet.optString("kind"))?1:-1);
    }
    boolean awaitingLabel(String code){
        try(Cursor c=db.rawQuery("SELECT 1 FROM events WHERE owner=? AND code=? AND kind='apply_label' AND state='pending' LIMIT 1",new String[]{owner,code})){
            return c.moveToFirst();
        }
    }
    void print(String type,String code,String printer,int copies){
        String id=UUID.randomUUID().toString();
        try{
            JSONObject packet=new JSONObject().put("id",id).put("at",System.currentTimeMillis())
                .put("kind","print_label").put("code",code).put("type",type).put("printer",printer).put("copies",copies);
            db.execSQL("INSERT INTO events(owner,id,kind,code,packet) VALUES(?,?,?,?,?)",new Object[]{owner,id,"print_label",code,packet.toString()});
        }catch(JSONException ex){throw new IllegalStateException(ex);}
    }
    void append(String kind,String code,int expected){
        String id=UUID.randomUUID().toString();
        JSONObject packet=new JSONObject();
        try{
            packet.put("id",id).put("at",System.currentTimeMillis()).put("kind",kind).put("code",code);
            if(expected>=0){
                packet.put("expected",expected);
                JSONObject prev=lastChange(code);
                if(prev!=null)packet.put("parent",prev.optString("id"));
            }
        }catch(JSONException ex){throw new IllegalArgumentException(ex);}
        db.execSQL("INSERT INTO events(owner,id,kind,code,packet) VALUES(?,?,?,?,?)",new Object[]{owner,id,kind,code,packet.toString()});
    }
    JSONArray batch(){
        JSONArray out=new JSONArray();
        try(Cursor c=db.rawQuery("SELECT packet FROM events WHERE owner=? AND state='pending' ORDER BY seq LIMIT 8",new String[]{owner})){
            while(c.moveToNext()){
                JSONObject p=parse(c.getString(0));
                if("print_label".equals(p.optString("kind"))){
                    if(out.length()==0)out.put(p);
                    break;
                }
                out.put(p);
            }
        }
        return out;
    }
    void acknowledge(JSONArray sent,JSONArray acks) throws JSONException {
        if(acks==null||acks.length()!=sent.length())throw new JSONException("Missing receipts");
        db.beginTransaction();
        try{
            for(int i=0;i<sent.length();i++){
                JSONObject receipt=acks.getJSONObject(i), packet=sent.getJSONObject(i);
                String id=packet.getString("id"),state=receipt.getString("status");
                if(!id.equals(receipt.getString("id"))||!("ok".equals(state)||"conflict".equals(state)||"rejected".equals(state)))throw new JSONException("Invalid receipt");
                String code=packet.getString("code");
                if("apply_label".equals(packet.optString("kind"))){
                    db.execSQL("DELETE FROM cache WHERE owner=? AND k=?",new Object[]{owner,"item:"+code});
                }
                if(packet.has("expected")){
                    JSONObject card=cached("item:"+code);
                    if("ok".equals(state)&&!receipt.optBoolean("deleted")&&card!=null){
                        card.getJSONObject("item").put("quantity",receipt.getInt("quantity"));
                        remember("item:"+code,card);
                    }else db.execSQL("DELETE FROM cache WHERE owner=? AND k=?",new Object[]{owner,"item:"+code});
                }
                db.execSQL("UPDATE events SET state=?,note=? WHERE owner=? AND id=?",new Object[]{state,receipt.optString("error",receipt.optString("note","")),owner,id});
            }
            db.setTransactionSuccessful();
        }finally{db.endTransaction();}
    }
    Cursor history(){
        return db.rawQuery("SELECT packet,state,note,id FROM events WHERE owner=? ORDER BY CASE WHEN state IN ('conflict','rejected') THEN 0 ELSE 1 END,seq DESC LIMIT 100",new String[]{owner});
    }
    void reviewed(String id){
        db.execSQL("UPDATE events SET state='reviewed' WHERE owner=? AND id=? AND state IN ('conflict','rejected')",new Object[]{owner,id});
    }
    void close(){db.close();}
}
